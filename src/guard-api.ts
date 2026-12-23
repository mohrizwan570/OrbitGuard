import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { AllowanceLedger, validatePolicy, type AllowancePolicy } from "./policy.js";
import { authorizePayment, recordPayment, type PaymentRequirement } from "./x402.js";

/**
 * HTTP guard API for AI agents.
 *
 * A human registers an allowance once (POST /allowances). Before paying,
 * the agent sends the x402-style payment requirement it received to
 * POST /allowances/:id/authorize for a dry-run decision, or to
 * POST /allowances/:id/record to authorize and book it against the
 * cumulative cap in one step. GET /allowances/:id returns spent,
 * remaining, and receipts so the human can audit what the agent did.
 *
 * The API holds no keys and signs nothing. Settlement stays with the
 * claimable-balance allowance in stellar.ts. State is in memory, which
 * fits a local sidecar next to one agent; restart clears allowances.
 */

const MAX_BODY_BYTES = 16_384;

interface AllowanceState {
  id: string;
  ledger: AllowanceLedger;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).length;
    if (total > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePolicy(body: unknown): { policy?: AllowancePolicy; errors: string[] } {
  if (!isRecord(body)) return { errors: ["body must be a JSON object"] };
  const expiresAt = new Date(String(body.expiresAt ?? ""));
  const policy: AllowancePolicy = {
    agent: String(body.agent ?? ""),
    recipient: String(body.recipient ?? ""),
    assetCode: String(body.assetCode ?? ""),
    maxAmount: Number(body.maxAmount),
    expiresAt,
    purpose: String(body.purpose ?? ""),
  };
  const errors: string[] = [];
  if (Number.isNaN(expiresAt.getTime())) errors.push("expiresAt must be an ISO date string");
  errors.push(...validatePolicy(policy));
  return errors.length ? { errors } : { policy, errors };
}

function parseRequirement(body: unknown): { requirement?: PaymentRequirement; errors: string[] } {
  if (!isRecord(body)) return { errors: ["body must be a JSON object"] };
  const fields = ["scheme", "network", "assetCode", "amount", "payTo", "resource"] as const;
  const errors = fields
    .filter((field) => typeof body[field] !== "string" || !(body[field] as string).trim())
    .map((field) => `${field} is required`);
  if (errors.length) return { errors };
  return {
    requirement: {
      scheme: body.scheme as string,
      network: body.network as string,
      assetCode: body.assetCode as string,
      amount: body.amount as string,
      payTo: body.payTo as string,
      resource: body.resource as string,
    },
    errors,
  };
}

function allowanceView(state: AllowanceState) {
  const { policy } = state.ledger;
  return {
    id: state.id,
    agent: policy.agent,
    recipient: policy.recipient,
    assetCode: policy.assetCode,
    maxAmount: policy.maxAmount,
    expiresAt: policy.expiresAt.toISOString(),
    purpose: policy.purpose,
    spent: state.ledger.spent,
    remaining: state.ledger.remaining,
    receipts: state.ledger.receipts.map((r) => ({
      amount: r.amount,
      purpose: r.purpose,
      at: r.at.toISOString(),
    })),
  };
}

export function createGuardServer(): Server {
  const allowances = new Map<string, AllowanceState>();

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const parts = url.pathname.split("/").filter(Boolean);

      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, { ok: true, service: "orbitguard", network: "stellar-testnet" });
        return;
      }

      if (req.method === "POST" && url.pathname === "/allowances") {
        const { policy, errors } = parsePolicy(await readJson(req));
        if (!policy) {
          sendJson(res, 400, { allowed: false, reasons: errors });
          return;
        }
        const state: AllowanceState = { id: randomUUID(), ledger: new AllowanceLedger(policy) };
        allowances.set(state.id, state);
        sendJson(res, 201, allowanceView(state));
        return;
      }

      if (parts[0] === "allowances" && parts[1]) {
        const state = allowances.get(parts[1]);
        if (!state) {
          sendJson(res, 404, { allowed: false, reasons: ["allowance not found"] });
          return;
        }
        if (req.method === "GET" && parts.length === 2) {
          sendJson(res, 200, allowanceView(state));
          return;
        }
        if (req.method === "POST" && (parts[2] === "authorize" || parts[2] === "record")) {
          const { requirement, errors } = parseRequirement(await readJson(req));
          if (!requirement) {
            sendJson(res, 400, { allowed: false, reasons: errors });
            return;
          }
          const decision =
            parts[2] === "record"
              ? recordPayment(state.ledger, requirement)
              : authorizePayment(state.ledger, requirement);
          sendJson(res, decision.allowed ? 200 : 403, {
            ...decision,
            spent: state.ledger.spent,
            remaining: state.ledger.remaining,
          });
          return;
        }
      }

      sendJson(res, 404, { allowed: false, reasons: ["route not found"] });
    } catch (error) {
      const message = error instanceof Error ? error.message : "invalid request";
      sendJson(res, 400, { allowed: false, reasons: [message] });
    }
  });
}
