import type { Ctx } from "./context.js";
import { Repo } from "./context.js";
import type { Ports } from "./providers/ports.js";
import type { Store } from "./store.js";
import type { AgentKey, AgentRun, Campaign, Job } from "./types.js";
import { isoNow } from "./util.js";

export interface Deps {
  store: Store;
  ports: Ports;
  log: (msg: string, data?: Record<string, unknown>) => void;
}

export interface JobContext {
  deps: Deps;
  repo: Repo;
  ctx: Ctx;
  job: Job;
}

export type JobOutcome = { result: Record<string, unknown> } | { defer: { ms: number; reason: string } };
export type JobHandler = (jc: JobContext) => Promise<JobOutcome>;

export function repoFor(deps: Deps, ctx: Ctx) {
  return new Repo(deps.store, ctx);
}

/** Start an AgentRun row for a stage; the returned finisher records outcome, duration and spend. */
export function beginRun(repo: Repo, campaign: Pick<Campaign, "id"> | null, agent: AgentKey, stage: string, inputs: Record<string, unknown>, jobId: string | null, retries = 0) {
  const startedAt = isoNow();
  const run = repo.insert("agent_runs", {
    campaignId: campaign?.id ?? "",
    agent,
    stage,
    status: "running",
    startedAt,
    finishedAt: null,
    durationMs: null,
    retries,
    owner: repo.ctx.userName,
    inputs,
    outputs: {},
    spendMinor: 0,
    error: null,
    jobId,
  });
  return {
    run,
    finish(status: AgentRun["status"], outputs: Record<string, unknown>, spendMinor = 0, error: string | null = null) {
      const finishedAt = isoNow();
      return repo.update("agent_runs", run.id, { status, outputs, spendMinor, error, finishedAt, durationMs: Date.parse(finishedAt) - Date.parse(startedAt) });
    },
  };
}
