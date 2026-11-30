// Scheduler process: turns due scheduled publications into publish jobs.
import { config } from "./config.js";
import { log } from "./logger.js";
import { serverEngine } from "./ports.js";
import { SqliteStore } from "./sqlite-store.js";

const store = new SqliteStore(config.dbPath);
store.migrate();
const engine = await serverEngine(store);
log("scheduler.started", {});
setInterval(() => {
  try {
    const n = engine.schedulerTick();
    if (n) log("scheduler.enqueued", { publishJobs: n });
  } catch (e) {
    log("scheduler.error", { error: e instanceof Error ? e.message : String(e) });
  }
}, 1000);
