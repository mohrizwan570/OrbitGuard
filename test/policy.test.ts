import { describe, expect, it } from "vitest";
import { authorizeSpend, validatePolicy, type AllowancePolicy } from "../src/policy.js";

const policy: AllowancePolicy = {
  agent: "G" + "A".repeat(55),
  recipient: "G" + "B".repeat(55),
  assetCode: "XLM",
  maxAmount: 5,
  expiresAt: new Date("2027-01-01T00:00:00Z"),
  purpose: "research-api"
};

describe("OrbitGuard policy", () => {
  it("accepts a valid policy", () => {
    expect(validatePolicy(policy, new Date("2026-12-20T00:00:00Z"))).toEqual([]);
  });
  it("allows a matching spend", () => {
    expect(authorizeSpend(policy, { recipient: policy.recipient, assetCode: "XLM", amount: 2, purpose: "research-api", now: new Date("2026-12-20T00:00:00Z") }).allowed).toBe(true);
  });
  it("blocks over-cap and wrong-recipient spends", () => {
    const result = authorizeSpend(policy, { recipient: policy.agent, assetCode: "XLM", amount: 6, purpose: "research-api", now: new Date("2026-12-20T00:00:00Z") });
    expect(result.allowed).toBe(false);
    expect(result.reasons).toContain("amount exceeds the allowance cap");
    expect(result.reasons).toContain("recipient is outside the allowance");
  });
  it("blocks expired allowances", () => {
    expect(validatePolicy(policy, new Date("2027-01-02T00:00:00Z"))).toContain("expiry must be in the future");
  });
});

import { AllowanceLedger } from "../src/policy.js";

describe("OrbitGuard cumulative ledger", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const spend = (amount: number) => ({ recipient: policy.recipient, assetCode: "XLM", amount, purpose: "research-api", now });

  it("blocks split spends that together exceed the cap", () => {
    const ledger = new AllowanceLedger(policy);
    expect(ledger.record(spend(3)).allowed).toBe(true);
    const second = ledger.record(spend(3));
    expect(second.allowed).toBe(false);
    expect(second.reasons).toContain("cumulative spend exceeds the allowance cap");
    expect(ledger.spent).toBe(3);
    expect(ledger.remaining).toBe(2);
    expect(ledger.receipts).toHaveLength(1);
  });

  it("blocks wrong asset, purpose, and non-positive amounts", () => {
    expect(authorizeSpend(policy, { ...spend(1), assetCode: "USDC" }).reasons).toContain("asset is outside the allowance");
    expect(authorizeSpend(policy, { ...spend(1), purpose: "ads" }).reasons).toContain("purpose does not match the allowance");
    expect(authorizeSpend(policy, spend(0)).reasons).toContain("amount must be positive");
    expect(authorizeSpend(policy, spend(Number.NaN)).allowed).toBe(false);
  });
});

describe("OrbitGuard expiry boundary", () => {
  it("blocks a spend at the exact expiry moment", () => {
    const result = authorizeSpend(policy, {
      recipient: policy.recipient,
      assetCode: "XLM",
      amount: 1,
      purpose: "research-api",
      now: policy.expiresAt,
    });
    expect(result.allowed).toBe(false);
    expect(result.reasons).toContain("expiry must be in the future");
  });
});

describe("OrbitGuard per-payment limit", () => {
  const limited: AllowancePolicy = { ...policy, maxPerPayment: 2 };
  const spend = (amount: number) => ({ recipient: policy.recipient, assetCode: "XLM", amount, purpose: "research-api", now: new Date("2026-12-20T00:00:00Z") });

  it("blocks one payment above the per-payment limit even under the total cap", () => {
    const result = authorizeSpend(limited, spend(3));
    expect(result.allowed).toBe(false);
    expect(result.reasons).toContain("amount exceeds the per-payment limit");
    expect(authorizeSpend(limited, spend(2)).allowed).toBe(true);
  });

  it("rejects a per-payment limit above the cap or non-positive", () => {
    const now = new Date("2026-12-20T00:00:00Z");
    expect(validatePolicy({ ...policy, maxPerPayment: 6 }, now)).toContain("max per payment must be positive and no more than the allowance cap");
    expect(validatePolicy({ ...policy, maxPerPayment: 0 }, now)).toContain("max per payment must be positive and no more than the allowance cap");
  });
});
