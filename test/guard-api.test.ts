import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { createGuardServer } from "../src/guard-api.js";

const agent = "G" + "A".repeat(55);
const recipient = "G" + "B".repeat(55);
const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

let server: Server;
let base: string;

beforeAll(async () => {
  server = createGuardServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no test port");
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function post(path: string, body: unknown) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const requirement = (amount: string) => ({
  scheme: "exact",
  network: "stellar-testnet",
  assetCode: "XLM",
  amount,
  payTo: recipient,
  resource: "research-api",
});

describe("OrbitGuard guard API", () => {
  it("registers an allowance, authorizes, records, and audits receipts", async () => {
    const created = await post("/allowances", {
      agent,
      recipient,
      assetCode: "XLM",
      maxAmount: 5,
      expiresAt,
      purpose: "research-api",
    });
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    expect(created.json.remaining).toBe(5);

    const dryRun = await post(`/allowances/${id}/authorize`, requirement("2.5"));
    expect(dryRun.status).toBe(200);
    expect(dryRun.json.allowed).toBe(true);
    expect(dryRun.json.spent).toBe(0);

    const recorded = await post(`/allowances/${id}/record`, requirement("2.5"));
    expect(recorded.status).toBe(200);
    expect(recorded.json.remaining).toBe(2.5);

    const overCap = await post(`/allowances/${id}/record`, requirement("3"));
    expect(overCap.status).toBe(403);
    expect(overCap.json.allowed).toBe(false);
    expect(overCap.json.reasons).toContain("cumulative spend exceeds the allowance cap");

    const view = (await (await fetch(`${base}/allowances/${id}`)).json()) as Record<string, unknown>;
    expect(view.spent).toBe(2.5);
    expect(view.receipts).toHaveLength(1);
  });

  it("rejects an invalid policy and unknown allowances", async () => {
    const invalid = await post("/allowances", {
      agent: "not-a-key",
      recipient,
      assetCode: "XLM",
      maxAmount: 5,
      expiresAt,
      purpose: "research-api",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.json.reasons).toContain("agent must be a Stellar public key");

    const missing = await post("/allowances/nope/authorize", requirement("1"));
    expect(missing.status).toBe(404);
  });

  it("answers health checks", async () => {
    const health = (await (await fetch(`${base}/health`)).json()) as Record<string, unknown>;
    expect(health).toEqual({ ok: true, service: "orbitguard", network: "stellar-testnet" });
  });
});
