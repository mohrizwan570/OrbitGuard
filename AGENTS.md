# OrbitGuard run instructions

Stellar testnet only. No secrets, no mainnet funds. The only optional environment variable is `ORBITGUARD_STATE_FILE`, a local path that persists guard API allowances and receipts across restarts.

```bash
npm install
npm test
npm run build
npm run demo           # claim lifecycle, prints tx hashes and balances
npm run demo:reclaim   # reclaim-after-expiry lifecycle, about one minute
npm run demo:guard     # guard API decisions in one command, localhost only
npm run dashboard      # http://localhost:4173
npm run guard          # http://localhost:4174, agent guard API
```

The demos create disposable Friendbot-funded testnet accounts and never print secret keys. Verified transaction hashes are listed in `README.md`.
