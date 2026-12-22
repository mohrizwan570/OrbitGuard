import { describe, expect, it } from "vitest";
import { AllowanceLedger, type AllowancePolicy } from "../src/policy.js";
import { authorizePayment, parseAmount, recordPayment, type PaymentRequirement } from "../src/x402.js";

const policy: AllowancePolicy = {
  agent: "G" + "A".repeat(55),
  recipient: "G" + "B".repeat(55),
  assetCode: "XLM",
  maxAmount: 5,
  expiresAt: new Date("2027-01-01T00:00:00Z"),
  purpose: "research-api",
};

const now = new Date("2026-12-22T00:00:00Z");
const requirement = (overrides: Partial<PaymentRequirement> = {}): PaymentRequirement => ({
  scheme: "exact",
  network: "stellar-testnet",
  assetCode: "XLM",
  amount: "2.5",
  payTo: policy.recipient,
  resource: "research-api",
  ...overrides,
});

describe("OrbitGuard x402 payment guard", () => {
  it("allows a payment requirement inside the allowance", () => {
    const ledger = new AllowanceLedger(policy);
    const decision = recordPayment(ledger, requirement(), now);
    expect(decision.allowed).toBe(true);
    expect(decision.amount).toBe(2.5);
    expect(ledger.spent).toBe(2.5);
    expect(ledger.remaining).toBe(2.5);
  });

  it("blocks repeat payments that together exceed the cap", () => {
    const ledger = new AllowanceLedger(policy);
    expect(recordPayment(ledger, requirement({ amount: "3" }), now).allowed).toBe(true);
    const second = recordPayment(ledger, requirement({ amount: "3" }), now);
    expect(second.allowed).toBe(false);
    expect(second.reasons).toContain("cumulative spend exceeds the allowance cap");
    expect(ledger.spent).toBe(3);
  });

  it("blocks wrong recipient, resource, scheme, and network", () => {
    const ledger = new AllowanceLedger(policy);
    expect(authorizePayment(ledger, requirement({ payTo: policy.agent }), now).reasons)
      .toContain("recipient is outside the allowance");
    expect(authorizePayment(ledger, requirement({ resource: "ads" }), now).reasons)
      .toContain("purpose does not match the allowance");
    expect(authorizePayment(ledger, requirement({ scheme: "upto" }), now).allowed).toBe(false);
    expect(authorizePayment(ledger, requirement({ network: "stellar-mainnet" }), now).allowed).toBe(false);
    expect(ledger.spent).toBe(0);
  });

  it("rejects malformed amounts", () => {
    for (const amount of ["", "0", "-1", "1e3", "1.00000001", "abc", "1,5"]) {
      expect(parseAmount(amount)).toBeNull();
    }
    expect(parseAmount("0.0000001")).toBe(0.0000001);
    const ledger = new AllowanceLedger(policy);
    expect(authorizePayment(ledger, requirement({ amount: "1e3" }), now).allowed).toBe(false);
  });
});
