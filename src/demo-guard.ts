import { createGuardServer } from "./guard-api.js";

/**
 * One-command guard API demo for judges and agents.
 *
 * Starts the guard sidecar on an ephemeral local port, registers a
 * human-set allowance (5 XLM cap, 2 XLM per-payment limit), then walks
 * the decisions an agent would hit: an allowed payment, a payment
 * denied by the per-payment limit, a split spend denied by the
 * cumulative cap, and the human revoke kill switch denying everything
 * after it. No keys, no signing, no network beyond localhost.
 */

const agent = "G" + "A".repeat(55);
const recipient = "G" + "B".repeat(55);

async function post(base: string, path: string, body: unknown) {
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

function show(label: string, result: { status: number; json: Record<string, unknown> }) {
  console.log(`${label}: HTTP ${result.status} ${JSON.stringify(result.json)}`);
}

async function main() {
  const server = createGuardServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no demo port");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const created = await post(base, "/allowances", {
      agent,
      recipient,
      assetCode: "XLM",
      maxAmount: 5,
      maxPerPayment: 2,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      purpose: "research-api",
    });
    show("register allowance cap 5, per-payment 2", created);
    const id = created.json.id as string;

    show("record 2 XLM (allowed)", await post(base, `/allowances/${id}/record`, requirement("2")));
    show("record 3 XLM (per-payment limit)", await post(base, `/allowances/${id}/record`, requirement("3")));
    show("record 2 XLM (allowed)", await post(base, `/allowances/${id}/record`, requirement("2")));
    show("record 2 XLM (cumulative cap)", await post(base, `/allowances/${id}/record`, requirement("2")));
    show("human revoke kill switch", await post(base, `/allowances/${id}/revoke`, {}));
    show("record 0.5 XLM after revoke", await post(base, `/allowances/${id}/record`, requirement("0.5")));

    const audit = (await (await fetch(`${base}/allowances/${id}`)).json()) as Record<string, unknown>;
    console.log(`audit: ${JSON.stringify(audit)}`);
    if (audit.spent !== 4 || audit.remaining !== 1 || audit.status !== "revoked") {
      throw new Error("guard demo audit mismatch");
    }
    console.log("Guard demo OK: cap, per-payment limit, and revoke all enforced.");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
