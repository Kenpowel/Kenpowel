// Durable job queue on the main store (transactional outbox): a service writes
// its domain change and the follow-up job in one transaction; workers claim
// jobs, run them, and record each attempt. Idempotency keys make enqueue safe
// to repeat.
import type { Repo } from "./context.js";
import { AppError, RateLimitError, isRetryable } from "./errors.js";
import type { Store } from "./store.js";
import { UniqueViolation } from "./store.js";
import type { Job, JobQueue } from "./types.js";
import { backoffMs, isoNow, uid } from "./util.js";

export interface EnqueueInput {
  queue: JobQueue;
  type: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  campaignId?: string | null;
  accountId?: string | null;
  runAfter?: string;
  maxAttempts?: number;
}

export function enqueue(repo: Repo, input: EnqueueInput): { job: Job; created: boolean } {
  const existing = repo.one("jobs", { idempotencyKey: input.idempotencyKey });
  if (existing) return { job: existing, created: false };
  try {
    const job = repo.insert("jobs", {
      queue: input.queue,
      type: input.type,
      payload: input.payload,
      status: "queued",
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 5,
      runAfter: input.runAfter ?? isoNow(),
      lockedUntil: null,
      idempotencyKey: input.idempotencyKey,
      lastError: null,
      campaignId: input.campaignId ?? null,
      accountId: input.accountId ?? null,
      result: null,
    });
    return { job, created: true };
  } catch (e) {
    if (e instanceof UniqueViolation) return { job: repo.one("jobs", { idempotencyKey: input.idempotencyKey })!, created: false };
    throw e;
  }
}

const LOCK_MS = 5 * 60_000;

/** Claim the next runnable job (system-level: spans tenants). */
export function claimNext(store: Store, queues: JobQueue[] | null, now: number): Job | null {
  return store.tx(() => {
    const nowIso = new Date(now).toISOString();
    const candidates = [
      ...store.find("jobs", { status: "queued" }).filter((j) => j.runAfter <= nowIso),
      ...store.find("jobs", { status: "running" }).filter((j) => j.lockedUntil !== null && j.lockedUntil < nowIso), // crashed worker
    ]
      .filter((j) => !queues || queues.includes(j.queue))
      .sort((a, b) => (a.runAfter === b.runAfter ? a.createdAt.localeCompare(b.createdAt) : a.runAfter.localeCompare(b.runAfter)));
    const job = candidates[0];
    if (!job) return null;
    return store.update("jobs", job.id, {
      status: "running",
      attempts: job.attempts + 1,
      lockedUntil: new Date(now + LOCK_MS).toISOString(),
      updatedAt: nowIso,
    });
  });
}

function attempt(store: Store, job: Job, status: "succeeded" | "failed" | "retry_scheduled" | "dead" | "deferred", startedAt: string, error: string | null, retryAfterMs: number | null) {
  const now = isoNow();
  store.insert("job_attempts", { id: uid("att"), workspaceId: job.workspaceId, createdAt: now, updatedAt: now, traceId: job.traceId, jobId: job.id, attempt: job.attempts, status, startedAt, finishedAt: now, error, retryAfterMs });
}

export function completeJob(store: Store, job: Job, startedAt: string, result: Record<string, unknown>) {
  store.tx(() => {
    store.update("jobs", job.id, { status: "succeeded", lockedUntil: null, result, lastError: null, updatedAt: isoNow() });
    attempt(store, job, "succeeded", startedAt, null, null);
  });
}

/** Postpone without consuming an attempt (paused campaign/account, quiet hours). */
export function deferJob(store: Store, job: Job, startedAt: string, ms: number, reason: string) {
  store.tx(() => {
    store.update("jobs", job.id, { status: "queued", attempts: Math.max(0, job.attempts - 1), lockedUntil: null, runAfter: new Date(Date.now() + ms).toISOString(), lastError: reason, updatedAt: isoNow() });
    attempt(store, job, "deferred", startedAt, reason, ms);
  });
}

/**
 * Record a failure. Retryable errors are rescheduled with Retry-After (when the
 * provider sent one) or bounded exponential backoff with jitter. Exhausted
 * jobs move to the dead-letter state; non-retryable ones to failed. Both are
 * visible to operators and can be replayed.
 */
export function failJob(store: Store, job: Job, startedAt: string, err: unknown): "retry" | "dead" | "failed" {
  const msg = err instanceof Error ? err.message : String(err);
  const retryable = isRetryable(err);
  return store.tx(() => {
    if (retryable && job.attempts < job.maxAttempts) {
      const delay = err instanceof RateLimitError ? err.retryAfterMs + Math.round(Math.random() * 250) : backoffMs(job.attempts);
      store.update("jobs", job.id, { status: "queued", lockedUntil: null, runAfter: new Date(Date.now() + delay).toISOString(), lastError: msg, updatedAt: isoNow() });
      attempt(store, job, "retry_scheduled", startedAt, msg, delay);
      return "retry";
    }
    const status = retryable ? "dead" : "failed";
    store.update("jobs", job.id, { status, lockedUntil: null, lastError: msg, updatedAt: isoNow(), result: err instanceof AppError ? { code: err.code } : null });
    attempt(store, job, status === "dead" ? "dead" : "failed", startedAt, msg, null);
    return status;
  });
}

export function replayJob(repo: Repo, jobId: string): Job {
  const job = repo.get("jobs", jobId);
  if (!["dead", "failed", "cancelled"].includes(job.status)) throw new AppError("conflict", `Only failed, dead-lettered or cancelled jobs can be replayed (job is ${job.status})`);
  repo.audit("job.replayed", "job", job.id, { type: job.type }, job.campaignId);
  return repo.update("jobs", job.id, { status: "queued", attempts: 0, runAfter: isoNow(), lastError: null });
}

export function cancelJob(repo: Repo, jobId: string): Job {
  const job = repo.get("jobs", jobId);
  if (job.status !== "queued") throw new AppError("conflict", `Only queued jobs can be cancelled (job is ${job.status})`);
  return repo.update("jobs", job.id, { status: "cancelled" });
}
