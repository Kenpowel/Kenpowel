// Worker process: claims and runs agent jobs. Run several with PULSE7_QUEUES
// (e.g. "pipeline", "publish", "engagement,analytics") to scale queues independently.
import type { JobQueue } from "../core/types.js";
import { config } from "./config.js";
import { log } from "./logger.js";
import { serverEngine } from "./ports.js";
import { SqliteStore } from "./sqlite-store.js";

const store = new SqliteStore(config.dbPath);
store.migrate();
const engine = await serverEngine(store);
const queues = config.workerQueues as JobQueue[] | null;
log("worker.started", { queues: queues ?? "all", llm: engine.deps.ports.llm.name, renderer: engine.deps.ports.renderer.name });
let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));
while (!stopping) {
  let job = null;
  try {
    job = await engine.processOne(queues);
    if (job) log("job.done", { type: job.type, status: job.status, attempts: job.attempts, jobId: job.id });
  } catch (e) {
    log("worker.crash", { error: e instanceof Error ? e.message : String(e) });
  }
  if (!job) await new Promise((r) => setTimeout(r, 300));
}
store.close();
