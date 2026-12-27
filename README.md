# OrbitGuard

OrbitGuard is a spending guardrail for AI agents on Stellar. A human creates a capped, expiring allowance for one recipient, asset, and purpose. The allowance is locked as a Stellar claimable balance: the recipient can claim before expiry, and the funder can reclaim after expiry. A policy engine rejects spends outside the cap, recipient, asset, purpose, or expiry before any transaction is built, a cumulative ledger stops an agent splitting one oversized spend into many under-cap requests, and an optional per-payment limit (`maxPerPayment`) stops one payment from draining the whole allowance at once.

Who it is for: anyone letting an AI agent pay for APIs, data, or services, who wants a hard budget ceiling and an automatic refund path for unspent funds instead of handing the agent a funded wallet.

## Why Stellar

Stellar claimable balances provide native time predicates, so the first version needs no custom contract custody. The recipient predicate is "before expiry", the funder predicate is "not before expiry", so Stellar itself enforces who can take the funds and when. Testnet Friendbot makes the demo free and reproducible. The roadmap adds Soroban policy contracts, stablecoin assets, and agent-payment receipts.

## Architecture

- `src/policy.ts`: `AllowancePolicy`, `validatePolicy`, `authorizeSpend`, and `AllowanceLedger` (cumulative cap, remaining balance, spend receipts).
- `src/stellar.ts`: Friendbot funding, claimable-balance allowance creation with Horizon receipt lookup, recipient claim, funder reclaim after expiry, balance existence and native balance reads. Testnet only.
- `src/demo.ts`: claim lifecycle demo with disposable testnet accounts.
- `src/demo-reclaim.ts`: reclaim-after-expiry lifecycle demo with a 35 second expiry.
- `src/demo-guard.ts`: one-command guard API demo, cap, per-payment limit, and revoke decisions over localhost HTTP.
- `docs/SUBMISSION.md`: hackathon submission text, run instructions, and verified testnet proof in one page.
- `dashboard/index.html` plus `src/dashboard-server.ts`: local dashboard that imports the same compiled policy module as the CLI, so the simulator cannot drift from the real rules.
- `src/x402.ts`: guard adapter for x402-style agent payment requirements. It checks scheme, network, amount format, recipient, asset, resource, expiry, and the cumulative cap before the agent signs anything.
- `src/guard-api.ts` plus `src/guard-server.ts`: local HTTP sidecar an agent calls before paying. A human registers an allowance, the agent asks for a dry-run decision or records a payment against the cumulative cap, and the human audits spent, remaining, and receipts. It holds no keys and signs nothing.
- `test/policy.test.ts`, `test/x402.test.ts`, and `test/guard-api.test.ts`: policy, authorization, cumulative-ledger, expiry-boundary, x402 payment-guard, and guard API tests.

## How to run

```bash
npm install
npm test
npm run build
npm run demo
```

That one command sequence is the demo. It funds disposable funder and recipient accounts with Friendbot, shows a blocked over-cap spend, an allowed spend, and a blocked split spend, then creates a 5 XLM claimable-balance allowance on Stellar testnet and has the recipient claim it. It prints transaction hashes, the balance ID, explorer links, and balances before and after the claim. No mainnet funds or secrets are used or printed, and no environment variables are needed.

More entry points, after `npm run build`:

```bash
npm run demo:reclaim   # 2 XLM allowance, 35s expiry, funder reclaims it
npm run demo:guard     # guard API decisions in one command, localhost only
npm run dashboard      # http://localhost:4173, policy simulator and proof links
npm run guard          # http://localhost:4174, agent guard API
```

Guard API flow: `POST /allowances` registers a human-set allowance and returns its id, `POST /allowances/:id/authorize` dry-runs an x402-style payment requirement, `POST /allowances/:id/record` authorizes and books it against the cumulative cap, and `GET /allowances` lists every allowance for audit, `GET /allowances/:id` returns spent, remaining, and receipts, and `POST /allowances/:id/revoke` is the human kill switch: every later authorize or record is denied with HTTP 403, revoking again is idempotent, and there is no un-revoke route. Denied payments return HTTP 403 with the reasons. State is in memory by default. Set `ORBITGUARD_STATE_FILE` to a local path to persist allowances, receipts, and revocations across restarts, so restarting the sidecar cannot reset the cumulative cap or revive a revoked allowance, for example `ORBITGUARD_STATE_FILE=./orbitguard-state.json npm run guard`. A corrupt or tampered state file fails closed at startup instead of starting from zero spent.

## Verified testnet runs, 21 Dec 2026

Claim lifecycle:

- Allowance created: tx `109efc9376eeb69b6549256231a9a9a185a080b722f5237bfabbec48e6e5bb73`, ledger 6362651, balance ID `000000002a4722477ffd0b0db4f4deee743c2bb9292cc5cda6875d9cf67509b4ea76c675`.
- Allowance claimed by recipient: tx `63b6e8a0fdcb4e056955e2daf3c94cb82bb10d39832bf2911b56e5346701a5ef`, ledger 6362652.
- Recipient balance moved 10000.0000000 to 10004.9999900 XLM (5 XLM minus the claim fee).

Reclaim lifecycle:

- Allowance created, 2 XLM, 35 second expiry: tx `f6dcc4f6ae8b3296d72762d3ebb48d172f522f2cffde7d0c763215a67e40dae0`, ledger 6363438, balance ID `000000000d4fe75a79e49de1260ae25618ac5c4dd5cd3ab4cc091c833db07eccce345929`.
- Reclaimed by funder after expiry: tx `7000c13044093852bf34bf60923453d1f538e7f8ef493f1bd907578ff2cab192`, ledger 6363447.
- Funder balance moved 9997.9999900 to 9999.9999800 XLM (2 XLM back minus the reclaim fee), recipient balance unchanged, and the claimable balance no longer exists on Horizon.

Latest claim lifecycle re-run, 27 Dec 2026: allowance tx `21188672e24f2b3a6c476629bc6d8768a70e008dbcfdd144f6fadc5a8f2c593b` (ledger 6467116), claim tx `7760552ed2e770fd685bab36dbaad1f4c414b07c23ae4650be5776887a01984d` (ledger 6467117), recipient balance 10000.0000000 to 10004.9999900 XLM, both verified successful on Horizon testnet.

Earlier foundation run, 20 Dec 2026: tx `a2c2e0aae841392fdd2e3b936236c2913f81854d2796b723f6b7bb8a8a996b6a`, ledger 6350087.

21 tests passing, TypeScript build passing, dashboard and guard API served locally and checked over HTTP. Guard API verified 23 Dec 2026: allowance registered with 5 XLM remaining, a 2.5 XLM payment recorded, and a further 3 XLM payment denied with HTTP 403 for exceeding the cumulative cap. Persistent guard state verified 24 Dec 2026: after a sidecar restart the same allowance still showed 2.5 XLM spent and 2.5 XLM remaining, and the over-cap payment was still denied. Revoke kill switch verified 25 Dec 2026: after revoking, record and authorize returned HTTP 403, and the allowance was still revoked with its spent total intact after a sidecar restart. Per-payment limit verified 26 Dec 2026: with a 5 XLM cap and a 2 XLM per-payment limit, a 3 XLM payment was denied with HTTP 403, a 2 XLM payment recorded, and the limit still applied after a sidecar restart. Guard demo verified 27 Dec 2026: `npm run demo:guard` walks registration, allowed payments, per-payment and cumulative-cap denials, and the revoke kill switch in one command.

## Status and limits

Working today: policy validation, single and cumulative spend authorization, an x402-style payment-requirement guard, a local HTTP guard API for agents with optional persistent state, a human revoke kill switch, and an optional per-payment limit, testnet allowance creation, recipient claim, funder reclaim after expiry, receipts, demo CLIs, and a local dashboard. Not yet: full x402 settlement, stablecoin assets, Soroban onchain policy enforcement, a hosted dashboard, or wallet signing in the browser. The policy engine currently runs offchain before transaction building; the claimable balance enforces recipient and expiry onchain.

## License

MIT, see `LICENSE`.
