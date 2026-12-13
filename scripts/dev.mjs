import { spawn } from "node:child_process";

const api = spawn(process.execPath, ["server/index.ts", "--port", "4318"], {
  stdio: "inherit",
});
const web = spawn("npx", ["vite"], {
  stdio: "inherit",
});

function shutdown(signal) {
  api.kill(signal);
  web.kill(signal);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

api.on("exit", (code) => {
  if (code && code !== 0) {
    web.kill("SIGTERM");
    process.exit(code);
  }
});

web.on("exit", (code) => {
  api.kill("SIGTERM");
  process.exit(code ?? 0);
});
