import { Keypair } from "@stellar/stellar-sdk";
import type { AllowancePolicy } from "./policy.js";
import {
  allowanceExists,
  createAllowanceWithReceipt,
  fundTestnetAccount,
  getNativeBalance,
  reclaimAllowance,
} from "./stellar.js";

// Reclaim-after-expiry lifecycle on Stellar testnet with disposable
// Friendbot accounts. No mainnet funds, no secrets printed.
const funder = Keypair.random();
const agent = Keypair.random();
const recipient = Keypair.random();
await fundTestnetAccount(funder.publicKey());
await fundTestnetAccount(recipient.publicKey());

const expiresAt = new Date(Date.now() + 35_000);
const policy: AllowancePolicy = {
  agent: agent.publicKey(),
  recipient: recipient.publicKey(),
  assetCode: "XLM",
  maxAmount: 2,
  expiresAt,
  purpose: "research-api",
};

const receipt = await createAllowanceWithReceipt(policy, funder);
console.log("allowance created", receipt);
console.log("expires at", expiresAt.toISOString());
console.log("funder balance before reclaim", await getNativeBalance(funder.publicKey()));
console.log("recipient balance before reclaim", await getNativeBalance(recipient.publicKey()));

const waitMs = expiresAt.getTime() - Date.now() + 10_000;
console.log(`waiting ${Math.ceil(waitMs / 1000)}s for expiry`);
await new Promise((resolve) => setTimeout(resolve, Math.max(0, waitMs)));

const reclaim = await reclaimAllowance(receipt.balanceId, funder);
console.log("allowance reclaimed by funder", reclaim);
console.log("claimable balance still exists", await allowanceExists(receipt.balanceId));
console.log("funder balance after reclaim", await getNativeBalance(funder.publicKey()));
console.log("recipient balance after reclaim", await getNativeBalance(recipient.publicKey()));
console.log("funder", funder.publicKey());
console.log("agent", agent.publicKey());
console.log("recipient", recipient.publicKey());
