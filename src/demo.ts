import { Keypair } from "@stellar/stellar-sdk";
import { AllowanceLedger, type AllowancePolicy } from "./policy.js";
import {
  claimAllowance,
  createAllowanceWithReceipt,
  fundTestnetAccount,
  getNativeBalance,
} from "./stellar.js";

// Full lifecycle on Stellar testnet with disposable Friendbot accounts.
// No mainnet funds, no secrets printed.
const funder = Keypair.random();
const agent = Keypair.random();
const recipient = Keypair.random();
await fundTestnetAccount(funder.publicKey());
await fundTestnetAccount(recipient.publicKey());

const policy: AllowancePolicy = {
  agent: agent.publicKey(),
  recipient: recipient.publicKey(),
  assetCode: "XLM",
  maxAmount: 5,
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  purpose: "research-api",
};

const ledger = new AllowanceLedger(policy);
console.log("blocked over-cap spend", ledger.authorize({
  recipient: recipient.publicKey(), assetCode: "XLM", amount: 6, purpose: "research-api",
}));
console.log("allowed spend", ledger.record({
  recipient: recipient.publicKey(), assetCode: "XLM", amount: 5, purpose: "research-api",
}));
console.log("blocked split spend after cap used", ledger.authorize({
  recipient: recipient.publicKey(), assetCode: "XLM", amount: 1, purpose: "research-api",
}));

const receipt = await createAllowanceWithReceipt(policy, funder);
console.log("allowance created", receipt);
console.log("recipient balance before claim", await getNativeBalance(recipient.publicKey()));
const claim = await claimAllowance(receipt.balanceId, recipient);
console.log("allowance claimed", claim);
console.log("recipient balance after claim", await getNativeBalance(recipient.publicKey()));
console.log("funder", funder.publicKey());
console.log("agent", agent.publicKey());
console.log("recipient", recipient.publicKey());
