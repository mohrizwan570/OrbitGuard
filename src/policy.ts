export interface AllowancePolicy {
  agent: string;
  recipient: string;
  assetCode: string;
  maxAmount: number;
  expiresAt: Date;
  purpose: string;
}

export interface SpendRequest {
  recipient: string;
  assetCode: string;
  amount: number;
  purpose: string;
  now?: Date;
}

export function validatePolicy(policy: AllowancePolicy, now = new Date()): string[] {
  const errors: string[] = [];
  if (!/^G[A-Z2-7]{55}$/.test(policy.agent)) errors.push("agent must be a Stellar public key");
  if (!/^G[A-Z2-7]{55}$/.test(policy.recipient)) errors.push("recipient must be a Stellar public key");
  if (!/^[A-Za-z0-9]{1,12}$/.test(policy.assetCode)) errors.push("asset code is invalid");
  if (!Number.isFinite(policy.maxAmount) || policy.maxAmount <= 0) errors.push("max amount must be positive");
  if (policy.expiresAt <= now) errors.push("expiry must be in the future");
  if (!policy.purpose.trim()) errors.push("purpose is required");
  return errors;
}

export function authorizeSpend(policy: AllowancePolicy, request: SpendRequest): { allowed: boolean; reasons: string[] } {
  const now = request.now ?? new Date();
  const reasons = validatePolicy(policy, now);
  if (request.recipient !== policy.recipient) reasons.push("recipient is outside the allowance");
  if (request.assetCode !== policy.assetCode) reasons.push("asset is outside the allowance");
  if (!Number.isFinite(request.amount) || request.amount <= 0) reasons.push("amount must be positive");
  if (request.amount > policy.maxAmount) reasons.push("amount exceeds the allowance cap");
  if (request.purpose.trim() !== policy.purpose.trim()) reasons.push("purpose does not match the allowance");
  return { allowed: reasons.length === 0, reasons };
}

/**
 * Cumulative spend ledger for one allowance. authorizeSpend alone checks a
 * single request against the cap; the ledger also stops an agent splitting
 * one oversized spend into many under-cap requests.
 */
export class AllowanceLedger {
  readonly policy: AllowancePolicy;
  #spent = 0;
  readonly receipts: { amount: number; purpose: string; at: Date }[] = [];

  constructor(policy: AllowancePolicy) {
    this.policy = policy;
  }

  get spent(): number {
    return this.#spent;
  }

  get remaining(): number {
    return Math.max(0, this.policy.maxAmount - this.#spent);
  }

  authorize(request: SpendRequest): { allowed: boolean; reasons: string[] } {
    const result = authorizeSpend(this.policy, request);
    if (Number.isFinite(request.amount) && this.#spent + request.amount > this.policy.maxAmount) {
      result.reasons.push("cumulative spend exceeds the allowance cap");
      result.allowed = false;
    }
    return result;
  }

  record(request: SpendRequest): { allowed: boolean; reasons: string[] } {
    const result = this.authorize(request);
    if (result.allowed) {
      this.#spent += request.amount;
      this.receipts.push({ amount: request.amount, purpose: request.purpose, at: request.now ?? new Date() });
    }
    return result;
  }
}
