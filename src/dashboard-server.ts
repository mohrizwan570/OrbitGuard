import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

// Tiny local server for the OrbitGuard dashboard. Serves only the static
// dashboard page and the compiled policy module it imports. No secrets,
// no wallet, no signing: the dashboard is a policy simulator plus links
// to verified testnet transactions.
const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT ?? 4173);

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  const pathname = url.pathname === "/" ? "/dashboard/index.html" : url.pathname;
  const allowed =
    pathname === "/dashboard/index.html" || pathname === "/dist/policy.js";
  if (!allowed) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  try {
    const filePath = join(root, normalize(pathname));
    const body = await readFile(filePath);
    res.writeHead(200, {
      "content-type": contentTypes[extname(filePath)] ?? "application/octet-stream",
    });
    res.end(body);
  } catch {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("dashboard file missing, run npm run build first");
  }
});

server.listen(port, () => {
  console.log(`OrbitGuard dashboard at http://localhost:${port}`);
});
