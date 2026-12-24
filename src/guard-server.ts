import { createGuardServer } from "./guard-api.js";

// Local sidecar entry point. No keys, no signing, testnet policy only.
// Set ORBITGUARD_STATE_FILE to persist allowances and receipts across
// restarts, so the cumulative cap survives a sidecar restart.
const port = Number(process.env.PORT ?? 4174);
const stateFile = process.env.ORBITGUARD_STATE_FILE || undefined;
createGuardServer({ stateFile }).listen(port, () => {
  console.log(`OrbitGuard guard API at http://localhost:${port}`);
  console.log("POST /allowances, POST /allowances/:id/authorize, POST /allowances/:id/record");
  console.log(stateFile ? `State persisted to ${stateFile}` : "State in memory, set ORBITGUARD_STATE_FILE to persist it");
});
