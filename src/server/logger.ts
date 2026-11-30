import { redact } from "../core/util.js";

/** Structured JSON logs with credentials and personal fields redacted. */
export function log(msg: string, data: Record<string, unknown> = {}) {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), msg, ...(redact(data) as object) }) + "\n");
}
