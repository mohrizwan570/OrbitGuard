import type { AllowanceLedger } from "./policy.js";

/**
 * Guard adapter for x402-style agent payment requests.
 *
 * An x402 server answers a request with a payment requirement: pay this
 * amount, of this asset, to this address, for this resource. OrbitGuard
 * checks that requirement against the human-set allowance before the agent
 * signs anything, so a compromised or confused agent cannot pay outside
 * the cap, recipient, asset, purpose, or expiry the human approved.
 *
 * This module only authorizes. Settlement stays with the claimable-balance
 * allowance in stellar.ts, and no payment is built or signed here.
 */
export interface PaymentRequirement {
  /** Payment scheme offered by the server, for example "exact". */
  scheme: string;
  /** Network identifier, for example "stellar-testnet". */
  network: string;
  /** Asset code the server wants, for example "XLM". */
  assetCode: string;
  /** Decimal amount as a string, as x402 servers send it. */
  amount: string;
  /** Recipient Stellar public key. */
  payTo: string;
  /** Resource being paid for, used as the allowance purpose. */
  resource: string;
}

export interface PaymentDecision {
  allowed: boolean;
  reasons: string[];
  /** Parsed amount, present only when the amount string was valid. */
  amount?: number;
}

const SUPPORTED_NETWORKS = new Set(["stellar-testnet"]);

/** Parse a decimal amount string with at most 7 fractional digits (Stellar precision). */
export function parseAmount(amount: string): number | null {
  if (!/^\d+(\.\d{1,7})?$/.test(amount.trim())) return null;
  const value = Number(amount);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Check a payment requirement against the allowance without recording it. */
export function authorizePayment(
  ledger: AllowanceLedger,
  requirement: PaymentRequirement,
  now = new Date(),
): PaymentDecision {
  const reasons: string[] = [];
  if (requirement.scheme !== "exact") reasons.push(`unsupported payment scheme: ${requirement.scheme}`);
  if (!SUPPORTED_NETWORKS.has(requirement.network)) {
    reasons.push(`unsupported network: ${requirement.network}`);
  }
  const amount = parseAmount(requirement.amount);
  if (amount === null) {
    reasons.push("amount is not a valid positive decimal");
    return { allowed: false, reasons };
  }
  const result = ledger.authorize({
    recipient: requirement.payTo,
    assetCode: requirement.assetCode,
    amount,
    purpose: requirement.resource,
    now,
  });
  reasons.push(...result.reasons);
  return { allowed: reasons.length === 0, reasons, amount };
}

/** Authorize and, when allowed, record the payment against the cumulative cap. */
export function recordPayment(
  ledger: AllowanceLedger,
  requirement: PaymentRequirement,
  now = new Date(),
): PaymentDecision {
  const decision = authorizePayment(ledger, requirement, now);
  if (!decision.allowed || decision.amount === undefined) return decision;
  const recorded = ledger.record({
    recipient: requirement.payTo,
    assetCode: requirement.assetCode,
    amount: decision.amount,
    purpose: requirement.resource,
    now,
  });
  return { allowed: recorded.allowed, reasons: recorded.reasons, amount: decision.amount };
}
