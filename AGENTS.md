# OrbitGuard run instructions

Stellar testnet only. No environment variables, no secrets, no mainnet funds.

```bash
npm install
npm test
npm run build
npm run demo           # claim lifecycle, prints tx hashes and balances
npm run demo:reclaim   # reclaim-after-expiry lifecycle, about one minute
npm run dashboard      # http://localhost:4173
npm run guard          # http://localhost:4174, agent guard API
```

The demos create disposable Friendbot-funded testnet accounts and never print secret keys. Verified transaction hashes are listed in `README.md`.
