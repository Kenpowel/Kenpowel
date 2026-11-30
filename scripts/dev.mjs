// Starts the three processes (web, worker, scheduler) with prefixed logs.
import { execFileSync, spawn } from "node:child_process";

execFileSync(process.execPath, ["--no-warnings", "dist/server/migrate.js"], { stdio: "inherit" });
execFileSync(process.execPath, ["--no-warnings", "dist/server/seed.js"], { stdio: "inherit" });

const procs = [
  ["web", "dist/server/web.js"],
  ["worker", "dist/server/worker.js"],
  ["scheduler", "dist/server/scheduler.js"],
].map(([name, file]) => {
  const p = spawn(process.execPath, ["--no-warnings", file], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  const out = (d) => d.toString().split("\n").filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`));
  p.stdout.on("data", out);
  p.stderr.on("data", out);
  p.on("exit", (c) => console.log(`[${name}] exited ${c}`));
  return p;
});
const stop = () => { procs.forEach((p) => p.kill("SIGTERM")); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log(`Pulse7 running at ${process.env.PULSE7_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3456}`}`);
