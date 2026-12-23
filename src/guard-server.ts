import { createGuardServer } from "./guard-api.js";

// Local sidecar entry point. No keys, no signing, testnet policy only.
const port = Number(process.env.PORT ?? 4174);
createGuardServer().listen(port, () => {
  console.log(`OrbitGuard guard API at http://localhost:${port}`);
  console.log("POST /allowances, POST /allowances/:id/authorize, POST /allowances/:id/record");
});
