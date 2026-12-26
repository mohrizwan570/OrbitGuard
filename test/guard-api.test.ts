import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  it("persists spent and receipts across a restart, so the cap cannot reset", async () => {
    const dir = mkdtempSync(join(tmpdir(), "orbitguard-test-"));
    const stateFile = join(dir, "state.json");
    const start = async () => {
      const instance = createGuardServer({ stateFile });
      await new Promise<void>((resolve) => instance.listen(0, resolve));
      const address = instance.address();
      if (!address || typeof address === "string") throw new Error("no test port");
      return { instance, url: `http://127.0.0.1:${address.port}` };
    };
    const postTo = async (url: string, path: string, body: unknown) => {
      const response = await fetch(`${url}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };
    try {
      const first = await start();
      const created = await postTo(first.url, "/allowances", {
        agent,
        recipient,
        assetCode: "XLM",
        maxAmount: 5,
        expiresAt,
        purpose: "research-api",
      });
      const id = created.json.id as string;
      const recorded = await postTo(first.url, `/allowances/${id}/record`, requirement("2.5"));
      expect(recorded.json.remaining).toBe(2.5);
      await new Promise<void>((resolve) => first.instance.close(() => resolve()));

      const second = await start();
      const view = (await (await fetch(`${second.url}/allowances/${id}`)).json()) as Record<string, unknown>;
      expect(view.spent).toBe(2.5);
      expect(view.remaining).toBe(2.5);
      expect(view.receipts).toHaveLength(1);
      const overCap = await postTo(second.url, `/allowances/${id}/record`, requirement("3"));
      expect(overCap.status).toBe(403);
      await new Promise<void>((resolve) => second.instance.close(() => resolve()));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails closed on a corrupt state file instead of resetting spent", () => {
    const dir = mkdtempSync(join(tmpdir(), "orbitguard-test-"));
    const stateFile = join(dir, "state.json");
    try {
      writeFileSync(stateFile, "{ not json");
      expect(() => createGuardServer({ stateFile })).toThrow();
      writeFileSync(
        stateFile,
        JSON.stringify({
          version: 1,
          allowances: [
            {
              id: "tampered",
              policy: { agent, recipient, assetCode: "XLM", maxAmount: 5, expiresAt, purpose: "research-api" },
              receipts: [{ amount: 99, purpose: "research-api", at: new Date().toISOString() }],
            },
          ],
        }),
      );
      expect(() => createGuardServer({ stateFile })).toThrow("persisted receipts exceed the allowance cap");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });


  it("revoke is a human kill switch: later spends are denied and listing shows it", async () => {
    const created = await post("/allowances", {
      agent,
      recipient,
      assetCode: "XLM",
      maxAmount: 5,
      expiresAt,
      purpose: "research-api",
    });
    const id = created.json.id as string;
    expect(created.json.status).toBe("active");
    expect((await post(`/allowances/${id}/record`, requirement("1"))).status).toBe(200);

    const revoked = await post(`/allowances/${id}/revoke`, {});
    expect(revoked.status).toBe(200);
    expect(revoked.json.status).toBe("revoked");
    expect(revoked.json.revokedAt).toBeTruthy();
    expect(revoked.json.spent).toBe(1);

    // Idempotent: revoking again keeps the original timestamp.
    const again = await post(`/allowances/${id}/revoke`, {});
    expect(again.json.revokedAt).toBe(revoked.json.revokedAt);

    for (const route of ["authorize", "record"]) {
      const denied = await post(`/allowances/${id}/${route}`, requirement("1"));
      expect(denied.status).toBe(403);
      expect(denied.json.reasons).toContain("allowance has been revoked by the human owner");
      expect(denied.json.spent).toBe(1);
    }

    const list = (await (await fetch(`${base}/allowances`)).json()) as {
      allowances: Array<Record<string, unknown>>;
    };
    const mine = list.allowances.find((a) => a.id === id);
    expect(mine?.status).toBe("revoked");
    expect(mine?.remaining).toBe(4);
  });

  it("a revoked allowance stays revoked across a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "orbitguard-test-"));
    const stateFile = join(dir, "state.json");
    const start = async () => {
      const instance = createGuardServer({ stateFile });
      await new Promise<void>((resolve) => instance.listen(0, resolve));
      const address = instance.address();
      if (!address || typeof address === "string") throw new Error("no test port");
      return { instance, url: `http://127.0.0.1:${address.port}` };
    };
    const postTo = async (url: string, path: string, body: unknown) => {
      const response = await fetch(`${url}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };
    try {
      const first = await start();
      const created = await postTo(first.url, "/allowances", {
        agent,
        recipient,
        assetCode: "XLM",
        maxAmount: 5,
        expiresAt,
        purpose: "research-api",
      });
      const id = created.json.id as string;
      expect((await postTo(first.url, `/allowances/${id}/revoke`, {})).json.status).toBe("revoked");
      await new Promise<void>((resolve) => first.instance.close(() => resolve()));

      const second = await start();
      const view = (await (await fetch(`${second.url}/allowances/${id}`)).json()) as Record<string, unknown>;
      expect(view.status).toBe("revoked");
      const denied = await postTo(second.url, `/allowances/${id}/record`, requirement("1"));
      expect(denied.status).toBe(403);
      await new Promise<void>((resolve) => second.instance.close(() => resolve()));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces an optional per-payment limit below the total cap", async () => {
    const created = await post("/allowances", {
      agent, recipient, assetCode: "XLM", maxAmount: 5, maxPerPayment: 2, expiresAt, purpose: "research-api",
    });
    expect(created.status).toBe(201);
    expect(created.json.maxPerPayment).toBe(2);
    const id = created.json.id as string;
    const tooBig = await post(`/allowances/${id}/record`, requirement("3"));
    expect(tooBig.status).toBe(403);
    expect(tooBig.json.reasons).toContain("amount exceeds the per-payment limit");
    const ok = await post(`/allowances/${id}/record`, requirement("2"));
    expect(ok.status).toBe(200);
    expect(ok.json.remaining).toBe(3);
  });

  it("answers health checks", async () => {
    const health = (await (await fetch(`${base}/health`)).json()) as Record<string, unknown>;
    expect(health).toEqual({ ok: true, service: "orbitguard", network: "stellar-testnet" });
  });
});
