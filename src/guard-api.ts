import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { AllowanceLedger, validatePolicy, type AllowancePolicy } from "./policy.js";
import { authorizePayment, recordPayment, type PaymentRequirement } from "./x402.js";

/**
 * HTTP guard API for AI agents.
 *
 * A human registers an allowance once (POST /allowances). Before paying,
 * the agent sends the x402-style payment requirement it received to
 * POST /allowances/:id/authorize for a dry-run decision, or to
 * POST /allowances/:id/record to authorize and book it against the
 * cumulative cap in one step. GET /allowances and GET /allowances/:id
 * return spent, remaining, and receipts so the human can audit what the
 * agent did. POST /allowances/:id/revoke is the human kill switch: it
 * blocks every later authorize and record, survives restarts when state
 * is persisted, and cannot be undone through the API.
 *
 * The API holds no keys and signs nothing. Settlement stays with the
 * claimable-balance allowance in stellar.ts. State is in memory by
 * default; pass a state file (ORBITGUARD_STATE_FILE in guard-server.ts)
 * to persist allowances and receipts across restarts, so restarting the
 * sidecar cannot reset the cumulative cap. A corrupt state file fails
 * closed at startup instead of starting from zero spent.
 */

const MAX_BODY_BYTES = 16_384;

interface AllowanceState {
  id: string;
  ledger: AllowanceLedger;
  revokedAt?: Date;
}

export interface GuardServerOptions {
  stateFile?: string;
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
    ...(body.maxPerPayment !== undefined && body.maxPerPayment !== null ? { maxPerPayment: Number(body.maxPerPayment) } : {}),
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
    maxPerPayment: policy.maxPerPayment ?? null,
    expiresAt: policy.expiresAt.toISOString(),
    purpose: policy.purpose,
    status: state.revokedAt ? "revoked" : "active",
    revokedAt: state.revokedAt ? state.revokedAt.toISOString() : null,
    spent: state.ledger.spent,
    remaining: state.ledger.remaining,
    receipts: state.ledger.receipts.map((r) => ({
      amount: r.amount,
      purpose: r.purpose,
      at: r.at.toISOString(),
    })),
  };
}

function loadState(stateFile: string): Map<string, AllowanceState> {
  const allowances = new Map<string, AllowanceState>();
  if (!existsSync(stateFile)) return allowances;
  const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.allowances)) {
    throw new Error(`guard state file ${stateFile} has an unsupported format`);
  }
  for (const entry of parsed.allowances) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id || !isRecord(entry.policy)) {
      throw new Error(`guard state file ${stateFile} contains an invalid allowance`);
    }
    if (allowances.has(entry.id)) {
      throw new Error(`guard state file ${stateFile} contains a duplicate allowance id`);
    }
    const expiresAt = new Date(String(entry.policy.expiresAt ?? ""));
    const policy: AllowancePolicy = {
      agent: String(entry.policy.agent ?? ""),
      recipient: String(entry.policy.recipient ?? ""),
      assetCode: String(entry.policy.assetCode ?? ""),
      maxAmount: Number(entry.policy.maxAmount),
      ...(entry.policy.maxPerPayment !== undefined && entry.policy.maxPerPayment !== null ? { maxPerPayment: Number(entry.policy.maxPerPayment) } : {}),
      expiresAt,
      purpose: String(entry.policy.purpose ?? ""),
    };
    // An allowance may already be expired when the sidecar restarts. Keep it
    // for audit, so validate the shape against the epoch, not against now.
    // authorizeSpend still rejects new spends after expiry.
    const errors = validatePolicy(policy, new Date(0));
    if (Number.isNaN(expiresAt.getTime()) || errors.length) {
      throw new Error(`guard state file ${stateFile} contains an invalid policy: ${errors.join(", ")}`);
    }
    if (!Array.isArray(entry.receipts)) {
      throw new Error(`guard state file ${stateFile} contains invalid receipts`);
    }
    const receipts = entry.receipts.map((receipt) => {
      if (!isRecord(receipt)) throw new Error(`guard state file ${stateFile} contains an invalid receipt`);
      return {
        amount: Number(receipt.amount),
        purpose: String(receipt.purpose ?? ""),
        at: new Date(String(receipt.at ?? "")),
      };
    });
    let revokedAt: Date | undefined;
    if (entry.revokedAt !== undefined && entry.revokedAt !== null) {
      revokedAt = new Date(String(entry.revokedAt));
      if (Number.isNaN(revokedAt.getTime())) {
        throw new Error(`guard state file ${stateFile} contains an invalid revokedAt`);
      }
    }
    allowances.set(entry.id, {
      id: entry.id,
      ledger: AllowanceLedger.fromReceipts(policy, receipts),
      revokedAt,
    });
  }
  return allowances;
}

function saveState(stateFile: string, allowances: Map<string, AllowanceState>): void {
  const body = {
    version: 1,
    allowances: [...allowances.values()].map((state) => {
      const view = allowanceView(state);
      return {
        id: view.id,
        policy: {
          agent: view.agent,
          recipient: view.recipient,
          assetCode: view.assetCode,
          maxAmount: view.maxAmount,
          maxPerPayment: view.maxPerPayment,
          expiresAt: view.expiresAt,
          purpose: view.purpose,
        },
        revokedAt: view.revokedAt,
        receipts: view.receipts,
      };
    }),
  };
  mkdirSync(dirname(stateFile), { recursive: true });
  const tmpFile = `${stateFile}.tmp`;
  writeFileSync(tmpFile, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmpFile, stateFile);
}

export function createGuardServer(options: GuardServerOptions = {}): Server {
  const allowances = options.stateFile ? loadState(options.stateFile) : new Map<string, AllowanceState>();
  const persist = () => {
    if (options.stateFile) saveState(options.stateFile, allowances);
  };

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const parts = url.pathname.split("/").filter(Boolean);

      if (req.method === "GET" && url.pathname === "/health") {
        sendJson(res, 200, { ok: true, service: "orbitguard", network: "stellar-testnet" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/allowances") {
        sendJson(res, 200, { allowances: [...allowances.values()].map(allowanceView) });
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
        persist();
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
        if (req.method === "POST" && parts[2] === "revoke" && parts.length === 3) {
          await readJson(req).catch(() => ({}));
          if (!state.revokedAt) {
            state.revokedAt = new Date();
            persist();
          }
          sendJson(res, 200, allowanceView(state));
          return;
        }
        if (req.method === "POST" && (parts[2] === "authorize" || parts[2] === "record")) {
          const { requirement, errors } = parseRequirement(await readJson(req));
          if (!requirement) {
            sendJson(res, 400, { allowed: false, reasons: errors });
            return;
          }
          if (state.revokedAt) {
            sendJson(res, 403, {
              allowed: false,
              reasons: ["allowance has been revoked by the human owner"],
              spent: state.ledger.spent,
              remaining: state.ledger.remaining,
            });
            return;
          }
          const decision =
            parts[2] === "record"
              ? recordPayment(state.ledger, requirement)
              : authorizePayment(state.ledger, requirement);
          if (parts[2] === "record" && decision.allowed) persist();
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
