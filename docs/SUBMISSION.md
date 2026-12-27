# OrbitGuard, Stellar Hacks: Full Orbit submission

## Title

OrbitGuard, spending guardrail for AI agents on Stellar

## What it does

OrbitGuard lets a human give an AI agent a capped, expiring allowance for one recipient, asset, and purpose instead of a funded wallet. Funds are locked as a Stellar claimable balance, the recipient can claim before expiry, and the funder reclaims after expiry, so unspent money returns automatically. A policy engine and cumulative ledger reject spends outside the cap, recipient, asset, purpose, or expiry, including split spends, before any transaction is built. An optional per-payment limit stops one payment draining the whole allowance. An x402-style payment guard and a local HTTP guard API let an agent ask for a decision before it signs anything, and the human keeps a revoke kill switch that blocks every later spend, even across sidecar restarts when state is persisted.

## Who it is for

Anyone letting an AI agent pay for APIs, data, or services who wants a hard budget ceiling and an automatic refund path instead of handing the agent a funded wallet.

## How to run

```bash
npm install
npm test
npm run build
npm run demo
```

The demo funds disposable accounts with Friendbot on Stellar testnet, shows blocked and allowed spends, creates a 5 XLM claimable-balance allowance, and has the recipient claim it. More entry points: `npm run demo:reclaim`, `npm run demo:guard` (guard API decisions in one command, localhost only), `npm run dashboard`, and `npm run guard`. No mainnet funds, secrets, or environment variables are needed. `ORBITGUARD_STATE_FILE` optionally persists guard API state across restarts.

## Verified on Stellar testnet

- Claim lifecycle: allowance tx `109efc9376eeb69b6549256231a9a9a185a080b722f5237bfabbec48e6e5bb73` (ledger 6362651), claim tx `63b6e8a0fdcb4e056955e2daf3c94cb82bb10d39832bf2911b56e5346701a5ef` (ledger 6362652), recipient balance 10000.0000000 to 10004.9999900 XLM.
- Reclaim lifecycle: allowance tx `f6dcc4f6ae8b3296d72762d3ebb48d172f522f2cffde7d0c763215a67e40dae0` (ledger 6363438), reclaim tx `7000c13044093852bf34bf60923453d1f538e7f8ef493f1bd907578ff2cab192` (ledger 6363447), funder balance 9997.9999900 to 9999.9999800 XLM, claimable balance gone from Horizon.
- Latest claim re-run 27 Dec 2026: allowance tx `21188672e24f2b3a6c476629bc6d8768a70e008dbcfdd144f6fadc5a8f2c593b` (ledger 6467116), claim tx `7760552ed2e770fd685bab36dbaad1f4c414b07c23ae4650be5776887a01984d` (ledger 6467117), both successful on Horizon testnet.
- 21 tests passing, TypeScript build passing, guard API persistence, revoke, and per-payment limit verified over HTTP across restarts.

## Honest limits

The policy engine runs offchain before transaction building; the claimable balance enforces recipient and expiry onchain. Not yet: full x402 settlement, stablecoin assets, Soroban onchain policy enforcement, a hosted dashboard, or wallet signing in the browser. Roadmap: Soroban policy contracts, stablecoin allowances, and agent-payment receipts.
