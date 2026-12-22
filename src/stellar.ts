import { Asset, Claimant, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { validatePolicy, type AllowancePolicy } from "./policy.js";

export const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";

export async function fundTestnetAccount(publicKey: string): Promise<void> {
  const response = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  if (!response.ok) throw new Error(`Friendbot failed with HTTP ${response.status}`);
}

export async function createAllowance(policy: AllowancePolicy, funder: Keypair): Promise<{ hash: string; ledger: number }> {
  const errors = validatePolicy(policy);
  if (errors.length) throw new Error(errors.join("; "));
  if (policy.assetCode !== "XLM") throw new Error("foundation demo supports native XLM only");
  const server = new Horizon.Server(TESTNET_HORIZON);
  const account = await server.loadAccount(funder.publicKey());
  const expiry = Math.floor(policy.expiresAt.getTime() / 1000).toString();
  const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.createClaimableBalance({
      asset: Asset.native(),
      amount: policy.maxAmount.toFixed(7),
      claimants: [
        new Claimant(policy.recipient, Claimant.predicateBeforeAbsoluteTime(expiry)),
        new Claimant(funder.publicKey(), Claimant.predicateNot(Claimant.predicateBeforeAbsoluteTime(expiry)))
      ]
    }))
    .addMemo(Memo.text(`OrbitGuard:${policy.purpose}`.slice(0, 28)))
    .setTimeout(60)
    .build();
  tx.sign(funder);
  const result = await server.submitTransaction(tx);
  return { hash: result.hash, ledger: result.ledger };
}

export interface AllowanceReceipt {
  hash: string;
  ledger: number;
  balanceId: string;
  explorerUrl: string;
}

/** Create the allowance and resolve its claimable balance ID from Horizon. */
export async function createAllowanceWithReceipt(
  policy: AllowancePolicy,
  funder: Keypair,
): Promise<AllowanceReceipt> {
  const { hash, ledger } = await createAllowance(policy, funder);
  const server = new Horizon.Server(TESTNET_HORIZON);
  const page = await server.claimableBalances().claimant(policy.recipient).limit(10).call();
  const record = page.records.find(
    (r) => r.sponsor === funder.publicKey() && Number(r.amount) === policy.maxAmount,
  );
  if (!record) throw new Error(`claimable balance for tx ${hash} not found on Horizon`);
  return {
    hash,
    ledger,
    balanceId: record.id,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${hash}`,
  };
}

async function claimBalance(
  balanceId: string,
  claimant: Keypair,
  memo: string,
): Promise<{ hash: string; ledger: number; explorerUrl: string }> {
  const server = new Horizon.Server(TESTNET_HORIZON);
  const account = await server.loadAccount(claimant.publicKey());
  const tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.claimClaimableBalance({ balanceId }))
    .addMemo(Memo.text(memo))
    .setTimeout(60)
    .build();
  tx.sign(claimant);
  const result = await server.submitTransaction(tx);
  return {
    hash: result.hash,
    ledger: result.ledger,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${result.hash}`,
  };
}

/** Recipient claims the allowance before expiry. Testnet only. */
export async function claimAllowance(
  balanceId: string,
  claimant: Keypair,
): Promise<{ hash: string; ledger: number; explorerUrl: string }> {
  return claimBalance(balanceId, claimant, "OrbitGuard:claim");
}

/**
 * Funder reclaims an unclaimed allowance after expiry. The funder is a
 * claimant with a not-before-expiry predicate, so Stellar itself rejects
 * an early reclaim. Testnet only.
 */
export async function reclaimAllowance(
  balanceId: string,
  funder: Keypair,
): Promise<{ hash: string; ledger: number; explorerUrl: string }> {
  return claimBalance(balanceId, funder, "OrbitGuard:reclaim");
}

/** True while the claimable balance still exists on Horizon. */
export async function allowanceExists(balanceId: string): Promise<boolean> {
  const response = await fetch(`${TESTNET_HORIZON}/claimable_balances/${balanceId}`);
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Horizon claimable balance lookup failed with HTTP ${response.status}`);
  return true;
}

export async function getNativeBalance(publicKey: string): Promise<string> {
  const server = new Horizon.Server(TESTNET_HORIZON);
  const account = await server.loadAccount(publicKey);
  const native = account.balances.find((b) => b.asset_type === "native");
  return native?.balance ?? "0";
}
