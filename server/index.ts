import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isUnderForbiddenPath } from "./git-reader.ts";
import { createRequestHandler } from "./router.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

function parseCliArgs(argv: string[]) {
  let port = Number.parseInt(process.env.REPOPULSE_PORT ?? "4318", 10);
  if (!Number.isFinite(port) || port < 0) port = 4318;
  let host = "127.0.0.1";
  let workspaceRoot =
    process.env.REPOPULSE_WORKSPACE ?? path.resolve(projectRoot, "..");
  let staticDir: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) port = parsed;
      i += 1;
    } else if (arg === "--host" && argv[i + 1]) {
      host = argv[i + 1];
      i += 1;
    } else if (arg === "--workspace" && argv[i + 1]) {
      workspaceRoot = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === "--static" && argv[i + 1]) {
      staticDir = path.resolve(argv[i + 1]);
      i += 1;
    }
  }

  if (!staticDir) {
    const candidate = path.join(projectRoot, "dist");
    if (existsSync(path.join(candidate, "index.html"))) {
      staticDir = candidate;
    }
  }

  return { port, host, workspaceRoot, staticDir };
}

const config = parseCliArgs(process.argv.slice(2));
if (isUnderForbiddenPath(config.workspaceRoot)) {
  console.error("Error: workspace root cannot be inside iCloud Drive.");
  process.exit(2);
}

const server = createServer(
  createRequestHandler({
    workspaceRoot: config.workspaceRoot,
    staticDir: config.staticDir,
  }),
);

server.listen(config.port, config.host, () => {
  const addr = server.address() as AddressInfo | null;
  const boundPort = addr?.port ?? config.port;
  const url = `http://${config.host}:${boundPort}`;
  console.log(`REPOPULSE_READY ${JSON.stringify({ url, port: boundPort, workspaceRoot: config.workspaceRoot })}`);
});

function shutdown() {
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
