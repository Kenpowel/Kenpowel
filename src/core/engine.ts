// Application layer: wires the seven agents' job handlers, runs workers, and
// exposes the read models and commands used by the HTTP API and the browser demo.
import { campaignReport, decideExperiment, handleIngest, handleReport, latestSnapshots } from "./analytics.js";
import type { Ctx } from "./context.js";
import { Repo, require as requirePerm, systemCtx } from "./context.js";
import type { Deps, JobHandler } from "./deps.js";
import { repoFor } from "./deps.js";
import {
  approvePaymentLink, bookMeeting, decideReply, draftFollowUp, handleDemoBook, handleEngagement, handleSend, ingestWebhook, requestPaymentLink,
  signWebhook, simulateInboundPayload, suggestSlots, updateLead,
} from "./engagement.js";
import { AppError } from "./errors.js";
import {
  currentMedia, decideApproval, editContent, handleContent, handleProduction, handlePublish, handleReconcile, handleResearch, latestContent,
  recomputeCampaignState, rerunStage, retryPublication, schedulerTick, startCampaign,
} from "./pipeline.js";
import { capabilityFor, ALL_PLATFORMS } from "./providers/capabilities.js";
import { cancelJob, claimNext, completeJob, deferJob, enqueue, failJob, replayJob } from "./queue.js";
import { CreateCampaignInput, parseOrThrow } from "./schemas.js";
import { DEMO_ACCOUNT_IDS, SEED } from "./seed.js";
import type { AgentKey, Brand, Campaign, ConnectedAccount, Job, JobQueue, PlanFields } from "./types.js";
import { RULES, formatPost } from "./formatting.js";
import { handleBillingEvent, listPlans, listSubscriptions, publicPlans, publishPlans, resetPlans, savePlanDraft, startCheckout } from "./billing.js";
import type { BillingEvent } from "./billing.js";
import { AGENTS } from "./types.js";
import { isoNow, slugify, uid } from "./util.js";

export const AGENT_INFO: Record<AgentKey, { name: string; color: string; skills: string[]; handoff: string; jobTypes: string[] }> = {
  research: { name: "Research", color: "#7C9CFF", jobTypes: ["research.brief"], handoff: "Sourced brief", skills: ["Trend monitoring", "Competitor outlier detection", "Comment theme mining", "Hook analysis", "Audience & topic scoring", "Source-backed brief"] },
  content: { name: "Content Engine", color: "#B98CFF", jobTypes: ["content.package"], handoff: "Versioned content package", skills: ["Hook variants", "Scriptwriting", "Captions & localization", "CTA selection", "Brand voice review", "Factual claim review"] },
  production: { name: "Production", color: "#FF8FB1", jobTypes: ["production.render"], handoff: "Media package", skills: ["Storyboard", "Licensed visuals", "Voiceover", "Subtitles", "Video rendering", "Format & rights validation"] },
  distribution: { name: "Distribution", color: "#FFB86B", jobTypes: ["distribution.publish", "distribution.reconcile"], handoff: "Publication records", skills: ["Calendar scheduling", "Platform formatting", "Hashtag selection", "Approval enforcement", "Publishing & retries", "Post reconciliation"] },
  engagement: { name: "Engagement", color: "#5FD3B5", jobTypes: ["engagement.process", "engagement.send", "demo.inbound"], handoff: "Conversation + reply + lead event", skills: ["Inbound sync", "Intent classification", "Reply drafting", "Comment replies", "Inbound DM follow-up", "Escalation"] },
  analytics: { name: "Analytics", color: "#6FC3FF", jobTypes: ["analytics.ingest", "analytics.report"], handoff: "Metrics + ranked experiments", skills: ["Reach & engagement", "Retention tracking", "Creative comparison", "Funnel attribution", "Weekly reporting", "Research feedback"] },
  monetization: { name: "Monetization", color: "#F5D76E", jobTypes: ["demo.book"], handoff: "Lead, opportunity, meeting, billing ref", skills: ["Lead dedupe", "Qualification & scoring", "CRM opportunities", "Consent-aware follow-up", "Appointment booking", "Payment-link handoff"] },
};

export interface EngineOptions {
  allowLive?: boolean;
  publicWorkspaceId?: string;
}

export class Engine {
  readonly handlers: Record<string, JobHandler>;
  constructor(readonly deps: Deps, readonly opts: EngineOptions = {}) {
    this.handlers = {
      "research.brief": handleResearch,
      "content.package": handleContent,
      "production.render": handleProduction,
      "distribution.publish": handlePublish,
      "distribution.reconcile": handleReconcile,
      "engagement.process": handleEngagement,
      "engagement.send": handleSend,
      "analytics.ingest": handleIngest,
      "analytics.report": handleReport,
      "demo.inbound": (jc) => this.handleDemoInbound(jc),
      "demo.book": handleDemoBook,
    };
  }

  get store() {
    return this.deps.store;
  }

  repo(ctx: Ctx) {
    return repoFor(this.deps, ctx);
  }

  // ------------------------------------------------------------ worker
  async processOne(queues: JobQueue[] | null = null): Promise<Job | null> {
    const job = claimNext(this.store, queues, this.deps.ports.clock.now());
    if (!job) return null;
    const startedAt = isoNow();
    const ctx = systemCtx(job.workspaceId, job.type.split(".")[0], job.traceId);
    const handler = this.handlers[job.type];
    try {
      if (!handler) throw new AppError("internal", `No handler for ${job.type}`);
      const out = await handler({ deps: this.deps, repo: new Repo(this.store, ctx), ctx, job });
      if ("defer" in out) deferJob(this.store, job, startedAt, out.defer.ms, out.defer.reason);
      else completeJob(this.store, job, startedAt, out.result);
    } catch (e) {
      const outcome = failJob(this.store, job, startedAt, e);
      this.deps.log("job.failed", { type: job.type, jobId: job.id, outcome, error: e instanceof Error ? e.message : String(e) });
      if (outcome !== "retry") this.onTerminalFailure(job, e);
    }
    return this.store.get("jobs", job.id);
  }

  private onTerminalFailure(job: Job, e: unknown) {
    const repo = new Repo(this.store, systemCtx(job.workspaceId, "worker", job.traceId));
    const msg = e instanceof Error ? e.message : String(e);
    if (job.type === "distribution.publish") {
      const pub = repo.maybe("publications", job.payload.publicationId as string);
      if (pub && pub.status !== "published") repo.update("publications", pub.id, { status: "failed", lastError: msg });
      if (pub) recomputeCampaignState(repo, pub.campaignId);
    } else if (job.campaignId && ["research.brief", "content.package", "production.render"].includes(job.type)) {
      const c = repo.get("campaigns", job.campaignId);
      repo.update("campaigns", c.id, { currentStep: `Failed: ${job.type} (${msg}). Replay the job or rerun the stage.` });
    }
  }

  /** Run jobs until the queues are empty (or the time budget is spent). Used by tests and the browser demo. */
  async drain(maxMs = 20_000, queues: JobQueue[] | null = null): Promise<number> {
    const end = Date.now() + maxMs;
    let n = 0;
    while (Date.now() < end) {
      schedulerTick(this.deps);
      const job = await this.processOne(queues);
      if (job) {
        n++;
        continue;
      }
      const pending = this.store.find("jobs", { status: "queued" }).filter((j) => !queues || queues.includes(j.queue));
      if (!pending.length) break;
      const next = Math.min(...pending.map((j) => Date.parse(j.runAfter)));
      if (next - Date.now() > end - Date.now()) break;
      await new Promise((r) => setTimeout(r, Math.max(20, Math.min(500, next - Date.now()))));
    }
    return n;
  }

  schedulerTick() {
    return schedulerTick(this.deps);
  }

  // ------------------------------------------------------------ identity
  me(ctx: Ctx) {
    const repo = this.repo(ctx);
    const ws = repo.get("workspaces", ctx.workspaceId);
    return { user: { id: ctx.userId, name: ctx.userName, role: ctx.role }, workspace: { id: ws.id, name: ws.name, timezone: ws.timezone, defaultMode: ws.defaultMode }, llm: this.deps.ports.llm.name, renderer: this.deps.ports.renderer.name, liveAllowed: !!this.opts.allowLive };
  }

  /** Resolve a session user into a tenant context (server-side; never trusts client-provided workspace ids). */
  ctxForUser(userId: string, traceId = uid("trc")): Ctx {
    const user = this.store.get("users", userId);
    if (!user) throw new AppError("unauthenticated", "Unknown user");
    const role = this.store.find("user_roles", { userId })[0];
    if (!role) throw new AppError("forbidden", "User has no role in any workspace");
    return { workspaceId: role.workspaceId, userId, userName: user.name, role: role.role, brandIds: role.brandIds, traceId };
  }

  loginOptions() {
    return this.store.find("user_roles", {}).map((r) => ({ userId: r.userId, role: r.role, workspaceId: r.workspaceId, name: this.store.get("users", r.userId)?.name ?? r.userId, workspace: this.store.get("workspaces", r.workspaceId)?.name ?? "" }));
  }

  // ------------------------------------------------------------ overview
  overview(ctx: Ctx, f: { brandId?: string } = {}) {
    const repo = this.repo(ctx);
    const campaigns = repo.find("campaigns", f.brandId ? { brandId: f.brandId } : {}).filter((c) => c.state !== "archived");
    const ids = new Set(campaigns.map((c) => c.id));
    const jobs = repo.find("jobs").filter((j) => !j.campaignId || ids.has(j.campaignId));
    const runs = repo.find("agent_runs", {}, { orderBy: "createdAt", desc: true });
    const agents = AGENTS.map((key) => {
      const info = AGENT_INFO[key];
      const mine = jobs.filter((j) => info.jobTypes.includes(j.type));
      const last = runs.find((r) => r.agent === key);
      return {
        key, ...info,
        active: mine.filter((j) => j.status === "running" || j.status === "queued").length,
        failed: mine.filter((j) => j.status === "failed" || j.status === "dead").length,
        completed: mine.filter((j) => j.status === "succeeded").length,
        lastRun: last ? { status: last.status, at: last.finishedAt ?? last.startedAt, stage: last.stage, campaignId: last.campaignId, durationMs: last.durationMs } : null,
      };
    });
    const pubs = repo.find("publications").filter((p) => ids.has(p.campaignId));
    const leads = repo.find("leads").filter((l) => l.stage !== "unqualified");
    const opps = repo.find("opportunities");
    const money = (pick: (o: (typeof opps)[number]) => number) => {
      const m = new Map<string, number>();
      for (const o of opps) m.set(o.currency, (m.get(o.currency) ?? 0) + pick(o));
      return [...m].filter(([, v]) => v > 0).map(([currency, minor]) => ({ currency, minor }));
    };
    return {
      agents,
      kpis: {
        activeJobs: jobs.filter((j) => j.status === "running" || j.status === "queued").length,
        failedActions: jobs.filter((j) => j.status === "failed" || j.status === "dead").length + pubs.filter((p) => p.status === "failed").length,
        reviewQueue: repo.count("approvals", { status: "pending" }) + repo.count("conversations", { status: "awaiting_reply_approval" }) + repo.count("conversations", { status: "escalated" }),
        scheduledPosts: pubs.filter((p) => p.status === "scheduled").length,
        publishedPosts: pubs.filter((p) => p.status === "published").length,
        qualifiedLeads: leads.filter((l) => ["qualified", "meeting_booked", "won"].includes(l.stage)).length,
        bookedMeetings: repo.count("meetings", { status: "confirmed" }),
        pipeline: money((o) => (o.stage === "open" ? o.valueMinor : 0)),
        collected: money((o) => o.collectedMinor),
      },
      campaigns: campaigns.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
      failedJobs: jobs.filter((j) => j.status === "failed" || j.status === "dead").slice(0, 10),
      recentEvents: repo.find("audit_events", {}, { orderBy: "createdAt", desc: true, limit: 14 }),
    };
  }

  // ------------------------------------------------------------ campaigns
  brands(ctx: Ctx) {
    return this.repo(ctx).find("brands", {}, { orderBy: "name" });
  }

  listCampaigns(ctx: Ctx, f: { brandId?: string; state?: string; q?: string; page?: number; pageSize?: number; from?: string; to?: string; platform?: string }) {
    const repo = this.repo(ctx);
    let rows = repo.find("campaigns", f.brandId ? { brandId: f.brandId } : {}, { orderBy: "updatedAt", desc: true });
    if (f.state) rows = rows.filter((c) => c.state === f.state);
    if (f.q) rows = rows.filter((c) => c.name.toLowerCase().includes(f.q!.toLowerCase()));
    if (f.from) rows = rows.filter((c) => c.createdAt >= f.from!);
    if (f.to) rows = rows.filter((c) => c.createdAt <= f.to!);
    if (f.platform) rows = rows.filter((c) => c.channels.some((id) => repo.maybe("connected_accounts", id)?.platform === f.platform));
    return paginate(rows, f.page, f.pageSize);
  }

  createCampaign(ctx: Ctx, input: unknown) {
    requirePerm(ctx, "campaign.write");
    const v = parseOrThrow(CreateCampaignInput, input, "Campaign");
    const repo = this.repo(ctx);
    const created = repo.tx(() => {
      const brand = repo.get("brands", v.brandId);
      for (const id of v.channels) {
        const a = repo.get("connected_accounts", id);
        if (a.brandId !== brand.id) throw new AppError("validation_failed", `Account ${a.handle} belongs to another brand`);
      }
      const ws = repo.get("workspaces", ctx.workspaceId);
      const c = repo.insert("campaigns", {
        brandId: brand.id, name: v.name, slug: `${slugify(v.name)}-${uid("x").slice(2, 7)}`, objective: v.objective, offer: v.offer, audience: v.audience, markets: v.markets, languages: v.languages,
        channels: v.channels, postingFrequency: v.postingFrequency, budgetMinor: v.budgetMinor, currency: v.currency, goals: v.goals, mode: v.mode ?? ws.defaultMode, timezone: brand.timezone,
        state: "draft", paused: false, demo: false, currentStep: null, spendMinor: 0, experimentIds: [], scheduleAt: v.scheduleAt ?? null,
      });
      repo.audit("campaign.created", "campaign", c.id, { mode: c.mode }, c.id);
      return c;
    });
    if (v.autoStart) startCampaign(this.deps, ctx, created.id);
    return this.repo(ctx).get("campaigns", created.id);
  }

  startCampaign(ctx: Ctx, id: string) {
    return startCampaign(this.deps, ctx, id);
  }

  rerunStage(ctx: Ctx, id: string, stage: string, feedback?: string) {
    if (!["research", "content", "production"].includes(stage)) throw new AppError("validation_failed", "Stage must be research, content or production");
    return rerunStage(this.deps, ctx, id, stage as "research" | "content" | "production", feedback);
  }

  updateCampaign(ctx: Ctx, id: string, patch: { paused?: boolean; archived?: boolean; mode?: Campaign["mode"]; pauseAtApproval?: boolean }) {
    requirePerm(ctx, "campaign.write");
    const repo = this.repo(ctx);
    return repo.tx(() => {
      const c = repo.get("campaigns", id);
      const upd: Partial<Campaign> = {};
      if (patch.mode) upd.mode = patch.mode;
      if (patch.pauseAtApproval !== undefined) upd.pauseAtApproval = patch.pauseAtApproval;
      if (patch.paused !== undefined) {
        upd.paused = patch.paused;
        upd.currentStep = patch.paused ? "Paused by operator" : "Resumed";
        if (!patch.paused) for (const j of repo.find("jobs", { campaignId: c.id, status: "queued" })) repo.update("jobs", j.id, { runAfter: isoNow() });
      }
      if (patch.archived) {
        if (["publishing"].includes(c.state)) throw new AppError("conflict", "Wait for publishing to finish before archiving");
        this.cancelUnpublished(repo, c.id);
        upd.state = "archived";
      }
      repo.audit("campaign.updated", "campaign", c.id, patch as Record<string, unknown>, c.id, c.demo);
      return repo.update("campaigns", c.id, upd);
    });
  }

  private cancelUnpublished(repo: Repo, campaignId: string) {
    let n = 0;
    for (const j of repo.find("jobs", { campaignId, status: "queued" })) {
      repo.update("jobs", j.id, { status: "cancelled" });
      n++;
    }
    for (const p of repo.find("publications", { campaignId, status: "scheduled" })) {
      repo.update("publications", p.id, { status: "cancelled", lastError: "Cancelled by operator" });
      n++;
    }
    return n;
  }

  cancelCampaign(ctx: Ctx, id: string) {
    requirePerm(ctx, "campaign.write");
    const repo = this.repo(ctx);
    return repo.tx(() => {
      const c = repo.get("campaigns", id);
      const n = this.cancelUnpublished(repo, c.id);
      repo.audit("campaign.cancelled_unpublished", "campaign", c.id, { cancelled: n }, c.id, c.demo);
      recomputeCampaignState(repo, c.id);
      return { cancelled: n };
    });
  }

  campaignDetail(ctx: Ctx, id: string) {
    const repo = this.repo(ctx);
    const campaign = repo.get("campaigns", id);
    const brand = repo.get("brands", campaign.brandId);
    const accounts = campaign.channels.map((a) => repo.maybe("connected_accounts", a)).filter(Boolean).map((a) => publicAccount(a!));
    const briefs = repo.find("briefs", { campaignId: id }, { orderBy: "version", desc: true });
    const contents = repo.find("content_versions", { campaignId: id }, { orderBy: "version", desc: true });
    const latest = contents[0] ?? null;
    const media = repo.find("media_assets", { campaignId: id }, { orderBy: "createdAt", desc: true });
    const runs = repo.find("agent_runs", { campaignId: id }, { orderBy: "createdAt", desc: true });
    const jobs = repo.find("jobs", { campaignId: id }, { orderBy: "createdAt", desc: true });
    const approvals = repo.find("approvals", { campaignId: id }, { orderBy: "createdAt", desc: true });
    const publications = repo.find("publications", { campaignId: id }, { orderBy: "createdAt", desc: true });
    const conversations = repo.find("conversations", { campaignId: id }, { orderBy: "lastMessageAt", desc: true });
    const leads = repo.find("leads", { sourceCampaignId: id });
    const meetings = repo.find("meetings", { campaignId: id });
    const events = repo.find("audit_events", { campaignId: id }, { orderBy: "createdAt", desc: true, limit: 200 });
    const experiments = repo.find("experiments", { sourceCampaignId: id });
    const stageOf = (agent: AgentKey) => {
      const r = runs.filter((x) => x.agent === agent);
      const j = jobs.filter((x) => AGENT_INFO[agent].jobTypes.includes(x.type));
      const status = j.some((x) => x.status === "running") ? "running" : j.some((x) => x.status === "queued") ? "queued" : j.some((x) => x.status === "dead" || x.status === "failed") && !r.some((x) => x.status === "succeeded") ? "failed" : r.some((x) => x.status === "succeeded") ? "done" : "idle";
      return { agent, status, runs: r.length, retries: r.reduce((n, x) => n + x.retries, 0), lastRun: r[0] ?? null, spendMinor: r.reduce((n, x) => n + x.spendMinor, 0), durationMs: r.reduce((n, x) => n + (x.durationMs ?? 0), 0) };
    };
    return {
      campaign, brand, accounts, briefs, sources: briefs[0] ? repo.find("research_sources", { briefId: briefs[0].id }) : [], contents, latestContent: latest,
      currentMedia: latest ? currentMedia(repo, latest.id) : [], media, runs, jobs, approvals, publications, conversations, leads, meetings, events, experiments,
      stages: AGENTS.map(stageOf), report: publications.some((p) => p.status === "published") ? campaignReport(repo, id) : null,
    };
  }

  editContent(ctx: Ctx, contentVersionId: string, edit: Parameters<typeof editContent>[3]) {
    return editContent(this.deps, ctx, contentVersionId, edit);
  }

  approvals(ctx: Ctx, f: { status?: string; page?: number }) {
    const repo = this.repo(ctx);
    const rows = repo.find("approvals", f.status ? { status: f.status as never } : {}, { orderBy: "createdAt", desc: true }).map((a) => {
      const content = repo.maybe("content_versions", a.contentVersionId);
      return { approval: a, campaign: repo.maybe("campaigns", a.campaignId), content, media: repo.find("media_assets", {}).filter((m) => a.mediaAssetIds.includes(m.id)), accounts: a.accountIds.map((id) => repo.maybe("connected_accounts", id)).filter(Boolean).map((x) => publicAccount(x!)) };
    });
    return paginate(rows, f.page, 10);
  }

  decideApproval(ctx: Ctx, id: string, decision: "approved" | "rejected", note: string) {
    return decideApproval(this.deps, ctx, id, decision, note);
  }

  retryPublication(ctx: Ctx, id: string) {
    return retryPublication(this.deps, ctx, id);
  }

  calendar(ctx: Ctx, f: { from?: string; to?: string; brandId?: string; platform?: string }) {
    const repo = this.repo(ctx);
    const from = f.from ?? new Date(Date.now() - 3 * 86400000).toISOString();
    const to = f.to ?? new Date(Date.now() + 11 * 86400000).toISOString();
    return repo
      .find("publications", {}, { orderBy: "scheduledAt" })
      .filter((p) => (p.publishedAt ?? p.scheduledAt) >= from && (p.publishedAt ?? p.scheduledAt) <= to && (!f.platform || p.platform === f.platform))
      .map((p) => ({ publication: p, campaign: repo.maybe("campaigns", p.campaignId), account: publicAccount(repo.get("connected_accounts", p.accountId)) }))
      .filter((r) => !f.brandId || r.campaign?.brandId === f.brandId);
  }

  research(ctx: Ctx, f: { campaignId?: string }) {
    const repo = this.repo(ctx);
    return repo.find("briefs", f.campaignId ? { campaignId: f.campaignId } : {}, { orderBy: "createdAt", desc: true }).map((b) => ({ brief: b, campaign: repo.maybe("campaigns", b.campaignId), sources: repo.find("research_sources", { briefId: b.id }) }));
  }

  // ------------------------------------------------------------ jobs
  jobs(ctx: Ctx, f: { status?: string; campaignId?: string; page?: number }) {
    const repo = this.repo(ctx);
    let rows = repo.find("jobs", f.campaignId ? { campaignId: f.campaignId } : {}, { orderBy: "updatedAt", desc: true });
    if (f.status) rows = rows.filter((j) => (f.status === "failed" ? j.status === "failed" || j.status === "dead" : j.status === f.status));
    return paginate(rows.map((j) => ({ ...j, attemptsLog: repo.find("job_attempts", { jobId: j.id }, { orderBy: "createdAt" }) })), f.page, 15);
  }

  replayJob(ctx: Ctx, id: string) {
    requirePerm(ctx, "campaign.run");
    return replayJob(this.repo(ctx), id);
  }

  cancelJob(ctx: Ctx, id: string) {
    requirePerm(ctx, "campaign.run");
    return cancelJob(this.repo(ctx), id);
  }

  // ------------------------------------------------------------ inbox & CRM
  inbox(ctx: Ctx, f: { status?: string; platform?: string; campaignId?: string; handle?: string; page?: number }) {
    const repo = this.repo(ctx);
    let rows = repo.find("conversations", {}, { orderBy: "lastMessageAt", desc: true });
    if (f.handle) rows = rows.filter((c) => c.participantHandle.toLowerCase() === f.handle!.toLowerCase());
    if (f.status) rows = rows.filter((c) => c.status === f.status);
    if (f.platform) rows = rows.filter((c) => c.platform === f.platform);
    if (f.campaignId) rows = rows.filter((c) => c.campaignId === f.campaignId);
    return paginate(rows.map((c) => ({ conversation: c, messages: repo.find("messages", { conversationId: c.id }, { orderBy: "createdAt" }), campaign: repo.maybe("campaigns", c.campaignId), lead: repo.maybe("leads", c.leadId) })), f.page, 12);
  }

  decideReply(ctx: Ctx, messageId: string, decision: "approve" | "reject", text?: string) {
    return decideReply(this.deps, ctx, messageId, decision, text);
  }

  simulateInbound(ctx: Ctx, input: { accountId: string; publicationId?: string | null; kind: "comment" | "dm"; handle: string; text: string; deliveryId?: string }) {
    requirePerm(ctx, "inbox.reply");
    const repo = this.repo(ctx);
    const account = repo.get("connected_accounts", input.accountId);
    if (account.mode !== "fixture") throw new AppError("unsupported_capability", "Simulated inbound is only available for fixture (demo) accounts");
    const pub = input.publicationId ? repo.get("publications", input.publicationId) : null;
    const body = JSON.stringify(simulateInboundPayload(account, pub?.externalPostId ?? null, input.kind, input.handle, input.text, input.deliveryId ?? uid("dlv")));
    return ingestWebhook(this.deps, account.platform, body, signWebhook(this.deps.ports.webhookSecret(account.platform), body));
  }

  ingestWebhook(provider: string, rawBody: string, signature: string | null) {
    return ingestWebhook(this.deps, provider, rawBody, signature);
  }

  crm(ctx: Ctx, f: { stage?: string; q?: string; page?: number }) {
    const repo = this.repo(ctx);
    let leads = repo.find("leads", {}, { orderBy: "updatedAt", desc: true });
    if (f.stage) leads = leads.filter((l) => l.stage === f.stage);
    if (f.q) leads = leads.filter((l) => (l.handle + l.name + (l.email ?? "")).toLowerCase().includes(f.q!.toLowerCase()));
    const page = paginate(
      leads.map((l) => ({
        lead: l, opportunities: repo.find("opportunities", { leadId: l.id }), meetings: repo.find("meetings", { leadId: l.id }), touches: repo.find("attribution_touches", { leadId: l.id }, { orderBy: "at" }),
        campaign: repo.maybe("campaigns", l.sourceCampaignId), suppressed: !!repo.one("suppressions", { identityKey: l.identityKey }),
      })),
      f.page,
      12,
    );
    return { ...page, suppressions: repo.find("suppressions", {}, { orderBy: "createdAt", desc: true }) };
  }

  updateLead(ctx: Ctx, id: string, patch: Parameters<typeof updateLead>[3]) {
    return updateLead(this.deps, ctx, id, patch);
  }

  suggestSlots(ctx: Ctx) {
    return suggestSlots(this.deps, ctx);
  }

  bookMeeting(ctx: Ctx, leadId: string, slotStart: string, durationMin?: number) {
    return bookMeeting(this.deps, ctx, leadId, slotStart, durationMin);
  }

  requestPaymentLink(ctx: Ctx, oppId: string) {
    return requestPaymentLink(this.deps, ctx, oppId);
  }

  approvePaymentLink(ctx: Ctx, oppId: string) {
    return approvePaymentLink(this.deps, ctx, oppId);
  }

  draftFollowUp(ctx: Ctx, leadId: string) {
    return draftFollowUp(this.deps, ctx, leadId);
  }

  // ------------------------------------------------------------ analytics
  analytics(ctx: Ctx, f: { brandId?: string; campaignId?: string }) {
    const repo = this.repo(ctx);
    const campaigns = repo.find("campaigns", f.brandId ? { brandId: f.brandId } : {}).filter((c) => !f.campaignId || c.id === f.campaignId);
    const reports = campaigns.filter((c) => repo.count("metric_snapshots", { campaignId: c.id })).map((c) => campaignReport(repo, c.id));
    const snaps = campaigns.flatMap((c) => latestSnapshots(repo, c.id));
    return {
      reports,
      experiments: repo.find("experiments", f.brandId ? { brandId: f.brandId } : {}, { orderBy: "updatedAt", desc: true }),
      weekly: {
        from: new Date(Date.now() - 7 * 86400000).toISOString(), to: isoNow(),
        posts: snaps.length, views: snaps.reduce((n, s) => n + (s.metrics.views ?? 0), 0),
        leads: repo.find("leads").filter((l) => l.createdAt >= new Date(Date.now() - 7 * 86400000).toISOString() && l.stage !== "unqualified").length,
        meetings: repo.find("meetings", { status: "confirmed" }).filter((m) => m.createdAt >= new Date(Date.now() - 7 * 86400000).toISOString()).length,
      },
    };
  }

  decideExperiment(ctx: Ctx, id: string, decision: "accepted" | "rejected") {
    return decideExperiment(this.deps, ctx, id, decision);
  }

  // ------------------------------------------------------------ integrations
  integrations(ctx: Ctx) {
    const repo = this.repo(ctx);
    const accounts = repo.find("connected_accounts", {}, { orderBy: "platform" }).map((a) => ({ account: publicAccount(a), capabilities: this.deps.ports.social(a).capabilities(a) }));
    return {
      accounts,
      platforms: ALL_PLATFORMS.map((p) => ({ platform: p, capabilities: capabilityFor(p) })),
      ports: {
        languageModel: this.deps.ports.llm.name, textToSpeech: this.deps.ports.tts.name, renderer: this.deps.ports.renderer.name, storage: this.deps.ports.storage.name,
        sourceFeed: this.deps.ports.sourceFeed.name, calendar: this.deps.ports.calendar.name, billing: this.deps.ports.billing.name, crm: this.deps.ports.crm.name,
      },
    };
  }

  updateAccount(ctx: Ctx, id: string, patch: { paused?: boolean; mode?: ConnectedAccount["mode"]; fixtureBehavior?: ConnectedAccount["fixtureBehavior"]; reconnect?: boolean; config?: Record<string, string> }) {
    requirePerm(ctx, "integrations.write");
    const repo = this.repo(ctx);
    return repo.tx(() => {
      const a = repo.get("connected_accounts", id);
      const upd: Partial<ConnectedAccount> = {};
      if (patch.paused !== undefined) upd.paused = patch.paused;
      if (patch.fixtureBehavior) {
        if (a.mode !== "fixture") throw new AppError("validation_failed", "Failure injection is only for fixture accounts");
        upd.fixtureBehavior = patch.fixtureBehavior;
      }
      if (patch.mode && patch.mode !== a.mode) {
        if (a.demo) throw new AppError("validation_failed", "Demo accounts stay in fixture mode");
        if (patch.mode === "fixture") throw new AppError("validation_failed", "Only demo accounts use fixtures");
        if (patch.mode === "live") {
          if (!this.opts.allowLive) throw new AppError("forbidden", "Live publishing is disabled on this server (set PULSE7_ALLOW_LIVE=1 after provider verification)");
          if (!a.tokenCiphertext) throw new AppError("credentials_expired", "Connect the account with OAuth before going live");
          if (capabilityFor(a.platform).status === "planned") throw new AppError("unsupported_capability", `${a.platform} live adapter is not implemented yet`);
        }
        upd.mode = patch.mode;
      }
      if (patch.config) upd.config = { ...(a.config ?? {}), ...patch.config };
      if (patch.reconnect) {
        upd.status = "connected";
        if (a.fixtureBehavior === "auth_expired") upd.fixtureBehavior = "ok";
      }
      repo.audit("account.updated", "connected_account", a.id, patch as Record<string, unknown>);
      return publicAccount(repo.update("connected_accounts", a.id, upd));
    });
  }

  // ------------------------------------------------------------ billing
  get publicWorkspaceId() {
    return this.opts.publicWorkspaceId ?? SEED.workspaceId;
  }

  async billingOverview(ctx: Ctx) {
    requirePerm(ctx, "read");
    return { plans: listPlans(this.deps, ctx), provider: this.deps.ports.billing.name, mode: await this.deps.ports.billing.mode().catch(() => "error" as const), subscriptions: listSubscriptions(this.deps, ctx) };
  }

  savePlanDraft(ctx: Ctx, key: string, patch: Partial<PlanFields>) {
    return savePlanDraft(this.deps, ctx, key, patch);
  }

  publishPlans(ctx: Ctx, successUrl: string) {
    return publishPlans(this.deps, ctx, successUrl);
  }

  resetPlans(ctx: Ctx) {
    return resetPlans(this.deps, ctx);
  }

  publicPlans() {
    return publicPlans(this.deps, this.publicWorkspaceId);
  }

  startCheckout(input: { planKey: string; email?: string | null; successUrl: string; cancelUrl: string; source: string }) {
    return startCheckout(this.deps, this.publicWorkspaceId, input);
  }

  handleBillingEvent(ev: BillingEvent) {
    return handleBillingEvent(this.deps, this.publicWorkspaceId, ev);
  }

  /** Demo only: complete a simulated checkout as if Stripe had sent checkout.session.completed. */
  async simulateCheckout(sessionId: string, email: string) {
    if ((await this.deps.ports.billing.mode()) !== "fixture") throw new AppError("forbidden", "Simulated checkout is only available with the simulated Stripe");
    const repo = new Repo(this.store, systemCtx(this.publicWorkspaceId, "billing"));
    let sub = repo.one("subscriptions", { checkoutSessionId: sessionId });
    const planKey = sessionId.startsWith("plink_") ? sessionId.slice(6) : sub?.planKey;
    const plan = planKey ? repo.one("plans", { key: planKey }) : null;
    if (!plan) throw new AppError("not_found", "Unknown checkout session");
    const id = sessionId.startsWith("plink_") ? `cs_fixture_link_${Date.now().toString(36)}` : sessionId;
    const r = this.handleBillingEvent({
      id: `evt_fixture_${id}`, type: "checkout.session.completed", livemode: false,
      object: { id, customer: `cus_fixture_${email.replace(/\W/g, "").slice(0, 12)}`, subscription: `sub_fixture_${id.slice(-10)}`, customer_details: { email, name: null }, amount_total: plan.priceMinor, currency: plan.currency.toLowerCase(), metadata: { pulse7_plan: plan.key }, payment_link: sessionId.startsWith("plink_") ? plan.stripe.paymentLinkId : null },
    });
    sub = repo.one("subscriptions", { checkoutSessionId: id });
    return { ...r, subscription: sub };
  }

  checkoutStatus(sessionId: string) {
    const repo = new Repo(this.store, systemCtx(this.publicWorkspaceId, "billing"));
    const s = repo.one("subscriptions", { checkoutSessionId: sessionId });
    if (!s) throw new AppError("not_found", "Unknown checkout session");
    return { status: s.status, planName: s.planName, amountMinor: s.amountMinor, currency: s.currency, mode: s.mode };
  }

  // ------------------------------------------------------------ settings
  settings(ctx: Ctx) {
    const repo = this.repo(ctx);
    const ws = repo.get("workspaces", ctx.workspaceId);
    const people = repo.find("user_roles").map((r) => ({ userId: r.userId, role: r.role, name: this.store.get("users", r.userId)?.name ?? r.userId }));
    return {
      workspace: { id: ws.id, name: ws.name, timezone: ws.timezone, defaultMode: ws.defaultMode, financeApproverUserId: ws.financeApproverUserId ?? null },
      me: { id: ctx.userId, name: ctx.userName, role: ctx.role, canAdmin: ctx.role === "owner" },
      people,
      brands: repo.find("brands", {}, { orderBy: "name" }),
      accounts: repo.find("connected_accounts", {}, { orderBy: "platform" }).map((a) => ({ ...publicAccount(a), capability: this.deps.ports.social(a).capabilities(a).status })),
      ports: this.integrations(ctx).ports,
      flags: { liveAllowed: !!this.opts.allowLive, storeKind: this.store.kind, llmLive: this.deps.ports.llm.live },
    };
  }

  updateWorkspace(ctx: Ctx, patch: { defaultMode?: Campaign["mode"]; financeApproverUserId?: string | null; timezone?: string }) {
    requirePerm(ctx, "workspace.admin");
    const repo = this.repo(ctx);
    if (patch.financeApproverUserId && !repo.one("user_roles", { userId: patch.financeApproverUserId })) throw new AppError("validation_failed", "Finance approver must be a member of this workspace");
    repo.audit("workspace.updated", "workspace", ctx.workspaceId, patch as Record<string, unknown>);
    return repo.update("workspaces", ctx.workspaceId, patch);
  }

  updateBrand(ctx: Ctx, id: string, patch: Partial<Pick<Brand, "voice" | "allowedClaims" | "bannedPhrases" | "approvedReplyTopics" | "disclosures" | "landingUrl" | "spendCapMinor">>) {
    requirePerm(ctx, "campaign.write");
    const repo = this.repo(ctx);
    repo.get("brands", id);
    repo.audit("brand.updated", "brand", id, { fields: Object.keys(patch) });
    return repo.update("brands", id, patch);
  }

  /** Ready-to-publish kit: the exact text, title, hashtags and media each platform will receive, plus the Spokecast voiceover script. */
  assetKit(ctx: Ctx, campaignId: string) {
    const repo = this.repo(ctx);
    const campaign = repo.get("campaigns", campaignId);
    const content = latestContent(repo, campaignId);
    if (!content) return { campaign, content: null, items: [], spokecast: null, media: [] };
    const media = currentMedia(repo, content.id);
    const pubs = repo.find("publications", { campaignId, contentVersionId: content.id });
    const items = content.channelCopy.map((cc) => {
      const f = formatPost(cc.platform, cc, campaign, content.disclosures);
      const account = repo.maybe("connected_accounts", cc.accountId);
      return {
        platform: cc.platform, account: account ? publicAccount(account) : null, text: f.text, title: f.title, link: f.link, length: f.length, maxLength: RULES[cc.platform].maxText,
        hashtags: cc.hashtags.slice(0, RULES[cc.platform].maxHashtags), cta: cc.cta, issues: f.issues, publication: pubs.find((p) => p.accountId === cc.accountId) ?? null,
      };
    });
    let t = 0;
    const spokecast = {
      voice: this.deps.ports.tts.name,
      lines: content.script.map((s, i) => { const line = { n: i + 1, start: t, end: t + s.durationSec, onScreen: s.onScreen, voiceover: s.voiceover, visual: s.visual }; t += s.durationSec; return line; }),
      totalSec: t,
    };
    return { campaign, content, items, spokecast, media };
  }

  audit(ctx: Ctx, f: { campaignId?: string; page?: number }) {
    const repo = this.repo(ctx);
    return paginate(repo.find("audit_events", f.campaignId ? { campaignId: f.campaignId } : {}, { orderBy: "createdAt", desc: true }), f.page, 30);
  }

  // ------------------------------------------------------------ demo
  runDemo(ctx: Ctx, opts: { pauseAtApproval?: boolean; fresh?: boolean; chaos?: boolean }) {
    requirePerm(ctx, "campaign.run");
    const repo = this.repo(ctx);
    const existing = repo.find("campaigns", { demo: true }, { orderBy: "createdAt", desc: true }).find((c) => c.state !== "archived");
    if (existing && !opts.fresh) return { campaign: existing, created: false };
    const brand = repo.get("brands", SEED.brandId);
    const ig = repo.get("connected_accounts", SEED.igDemo), yt = repo.get("connected_accounts", SEED.ytDemo);
    const demoAccounts = DEMO_ACCOUNT_IDS.map((id) => repo.maybe("connected_accounts", id)).filter((a): a is ConnectedAccount => !!a);
    const n = repo.count("campaigns", { demo: true }) + 1;
    const campaign = repo.tx(() => {
      for (const a of demoAccounts) repo.update("connected_accounts", a.id, { fixtureBehavior: "ok", status: "connected", paused: false });
      if (opts.chaos) {
        repo.update("connected_accounts", ig.id, { fixtureBehavior: "timeout_once" });
        repo.update("connected_accounts", yt.id, { fixtureBehavior: "rate_limit_once" });
      }
      const c = repo.insert("campaigns", {
        brandId: brand.id, name: `Demo ${n} · Same-day delivery for Dubai SMEs`, slug: `demo-${n}-same-day`, objective: "Book walkthroughs with UAE SME owners. Keyword DEMO.",
        offer: "Free 15-minute dispatch walkthrough", audience: brand.audience, markets: brand.markets, languages: ["en", "ar"], channels: demoAccounts.map((a) => a.id), postingFrequency: "Demo: publish now",
        budgetMinor: 100000, currency: brand.currency, goals: { leads: 2, meetings: 1 }, mode: "automated", timezone: brand.timezone, state: "draft", paused: false, demo: true,
        currentStep: null, spendMinor: 0, experimentIds: [], scheduleAt: null, pauseAtApproval: !!opts.pauseAtApproval,
      });
      repo.audit("demo.started", "campaign", c.id, { pauseAtApproval: !!opts.pauseAtApproval, chaos: !!opts.chaos }, c.id, true);
      return c;
    });
    startCampaign(this.deps, ctx, campaign.id);
    return { campaign: repo.get("campaigns", campaign.id), created: true };
  }

  demoStatus(ctx: Ctx) {
    const repo = this.repo(ctx);
    const c = repo.find("campaigns", { demo: true }, { orderBy: "createdAt", desc: true }).find((x) => x.state !== "archived");
    if (!c) return { campaign: null, steps: [] as DemoStep[] };
    const content = latestContent(repo, c.id);
    const pubs = repo.find("publications", { campaignId: c.id });
    const convs = repo.find("conversations", { campaignId: c.id });
    const msgs = convs.flatMap((cv) => repo.find("messages", { conversationId: cv.id }));
    const leads = repo.find("leads", { sourceCampaignId: c.id });
    const meetings = repo.find("meetings", { campaignId: c.id, status: "confirmed" });
    const media = content ? currentMedia(repo, content.id) : [];
    const approval = repo.find("approvals", { campaignId: c.id }, { orderBy: "createdAt", desc: true })[0];
    const step = (key: string, label: string, done: boolean, detail: string, link?: string): DemoStep => ({ key, label, done, detail, link: link ?? null });
    const steps: DemoStep[] = [
      step("research", "Research brief with sources", repo.count("briefs", { campaignId: c.id }) > 0, `${repo.count("research_sources", { campaignId: c.id })} sources`, `#workflow/${c.id}/research`),
      step("content", "Hooks, script and EN/AR captions", !!content, content ? `v${content.version}, ${content.hooks.length} hooks` : "", `#workflow/${c.id}/content`),
      step("production", "Rendered vertical video and thumbnail", media.length > 0, media.map((m) => m.kind).join(", "), `#workflow/${c.id}/production`),
      step("approval", "Approval of exact version and accounts", approval?.status === "approved", approval ? `${approval.status}${approval.automatic ? " (automated policy)" : ""}` : "", "#approvals"),
      step("publish", `Published to ${pubs.length || 6} platforms (simulated)`, pubs.length > 0 && pubs.every((p) => p.status === "published"), pubs.map((p) => `${p.platform}: ${p.status}`).join(" · "), `#workflow/${c.id}/distribution`),
      step("inbound", "Inbound comment with keyword DEMO", msgs.some((m) => m.direction === "inbound"), `${msgs.filter((m) => m.direction === "inbound").length} inbound`, "#inbox"),
      step("reply", "Reply sent with campaign link", msgs.some((m) => m.direction === "outbound" && m.status === "sent"), `${msgs.filter((m) => m.status === "sent").length} sent, ${convs.filter((x) => x.status === "escalated").length} escalated`, "#inbox"),
      step("lead", "Lead created in CRM (deduplicated)", leads.length > 0, `${leads.length} lead(s)`, "#crm"),
      step("meeting", "Meeting booked once", meetings.length > 0, meetings[0] ? new Date(meetings[0].slotStart).toUTCString() : "", "#crm"),
      step("analytics", "Metrics ingested, missing data flagged", repo.count("metric_snapshots", { campaignId: c.id }) > 0, `${repo.count("metric_snapshots", { campaignId: c.id })} snapshots`, "#analytics"),
      step("experiment", "Experiment queued for the next research run", repo.count("experiments", { sourceCampaignId: c.id }) > 0, repo.find("experiments", { sourceCampaignId: c.id })[0]?.uncertainty ?? "", "#analytics"),
    ];
    return { campaign: c, steps };
  }

  /** Re-trigger every side effect of the demo run; idempotency keys and unique constraints must make each a no-op. */
  async replayDemo(ctx: Ctx, campaignId: string) {
    requirePerm(ctx, "campaign.run");
    const repo = this.repo(ctx);
    const c = repo.get("campaigns", campaignId);
    if (!c.demo) throw new AppError("validation_failed", "Replay is for demo campaigns");
    const before = { leads: repo.count("leads"), meetings: repo.count("meetings"), posts: repo.count("fixture_posts"), messages: repo.count("messages"), jobs: repo.count("jobs") };
    const results: { action: string; outcome: string }[] = [];
    for (const p of repo.find("publications", { campaignId })) {
      const r = enqueue(repo, { queue: "publish", type: "distribution.publish", payload: { publicationId: p.id }, idempotencyKey: `publish:${p.id}:r${p.attempts}`, campaignId, accountId: p.accountId });
      results.push({ action: `Publish ${p.platform} again`, outcome: r.created ? "queued (handler will skip: already published)" : `deduplicated by idempotency key (job ${r.job.status})` });
      const inbound = repo.find("jobs", { type: "demo.inbound", campaignId }).find((j) => j.payload.publicationId === p.id);
      if (inbound) {
        const account = repo.get("connected_accounts", p.accountId);
        const body = JSON.stringify(demoInboundPayload(account, p.externalPostId, p.id));
        const res = ingestWebhook(this.deps, account.platform, body, signWebhook(this.deps.ports.webhookSecret(account.platform), body));
        results.push({ action: "Re-deliver the same webhook", outcome: res.status === "duplicate" ? "duplicate delivery ignored" : `accepted (${res.messages} new)` });
      }
    }
    for (const m of repo.find("meetings", { campaignId })) {
      const r = await bookMeeting(this.deps, ctx, m.leadId, m.slotStart);
      results.push({ action: "Book the same meeting again", outcome: r.created ? "NEW meeting (unexpected)" : "returned the existing confirmed meeting" });
    }
    await this.drain(5000);
    const after = { leads: repo.count("leads"), meetings: repo.count("meetings"), posts: repo.count("fixture_posts"), messages: repo.count("messages"), jobs: repo.count("jobs") };
    repo.audit("demo.replayed", "campaign", c.id, { before, after }, c.id, true);
    return { results, before, after, duplicatesCreated: after.leads - before.leads + (after.meetings - before.meetings) + (after.posts - before.posts) + (after.messages - before.messages) };
  }

  private async handleDemoInbound({ repo, job }: Parameters<JobHandler>[0]) {
    const pub = repo.get("publications", job.payload.publicationId as string);
    const account = repo.get("connected_accounts", pub.accountId);
    const body = JSON.stringify(demoInboundPayload(account, pub.externalPostId, pub.id));
    const res = ingestWebhook(this.deps, account.platform, body, signWebhook(this.deps.ports.webhookSecret(account.platform), body));
    return { result: res };
  }

  // ------------------------------------------------------------ AIXO
  aixo(ctx: Ctx, text: string, confirm: boolean, plan?: AixoPlan) {
    const p = plan && confirm ? plan : parseAixo(this.repo(ctx), text);
    if (!confirm || p.kind === "unknown" || p.kind === "navigate") return { plan: p, executed: false as const };
    switch (p.kind) {
      case "create_campaign":
        return { plan: p, executed: true as const, result: this.createCampaign(ctx, { ...p.input, autoStart: true }) };
      case "run_demo":
        return { plan: p, executed: true as const, result: this.runDemo(ctx, {}) };
      case "pause_campaign":
      case "resume_campaign":
        return { plan: p, executed: true as const, result: this.updateCampaign(ctx, p.campaignId, { paused: p.kind === "pause_campaign" }) };
    }
  }
}

export interface DemoStep {
  key: string;
  label: string;
  done: boolean;
  detail: string;
  link: string | null;
}

export function demoInboundPayload(account: ConnectedAccount, postExternalId: string | null, pubId: string) {
  const p = simulateInboundPayload(account, postExternalId, "comment", "sara.ops.dxb", "DEMO 🙌 we ship about 80 parcels a day, can you show me how this works?", `demo-dlv-${pubId}`);
  const extra = [
    { handle: "khalid.trading", text: "كم السعر لـ ٥٠ شحنة يومياً؟" },
    { handle: "j.morris.retail", text: "My parcel never arrived last week and nobody answered. Terrible." },
    { handle: "noor.designs", text: "stop" },
  ].map((e, i) => ({ ...simulateInboundPayload(account, postExternalId, "comment", e.handle, e.text, `demo-dlv-${pubId}-${i}`).events[0] }));
  return { ...p, events: [...p.events, ...extra] };
}

export type AixoPlan =
  | { kind: "create_campaign"; summary: string; input: Record<string, unknown>; externalWrites: string[] }
  | { kind: "run_demo"; summary: string; externalWrites: string[] }
  | { kind: "pause_campaign" | "resume_campaign"; summary: string; campaignId: string; externalWrites: string[] }
  | { kind: "navigate"; summary: string; to: string; externalWrites: string[] }
  | { kind: "unknown"; summary: string; suggestions: string[]; externalWrites: string[] };

function nextMondayNineDubai(): string {
  const d = new Date();
  const day = d.getUTCDay();
  const add = ((8 - day) % 7) || 7;
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + add, 5, 0, 0)); // 09:00 Asia/Dubai = 05:00 UTC
  return m.toISOString();
}

export function parseAixo(repo: Repo, raw: string): AixoPlan {
  const text = raw.replace(/^\s*(hey|hi|ok)?\s*,?\s*aixo[,:]?\s*/i, "").trim();
  const t = text.toLowerCase();
  if (/\b(run|start|show)\b.*\bdemo\b/.test(t)) return { kind: "run_demo", summary: "Run the guided demo on fixture accounts (no live posts).", externalWrites: [] };
  const nav = t.match(/\b(open|show|go to)\b.*\b(leads|crm|inbox|analytics|calendar|approvals|integrations|campaigns|studio|research)\b/);
  if (nav) {
    const map: Record<string, string> = { leads: "crm", crm: "crm", inbox: "inbox", analytics: "analytics", calendar: "calendar", approvals: "approvals", integrations: "integrations", campaigns: "campaigns", studio: "studio", research: "research" };
    return { kind: "navigate", summary: `Open ${nav[2]}`, to: `#${map[nav[2]]}`, externalWrites: [] };
  }
  const pr = t.match(/\b(pause|resume)\b\s+(?:the\s+)?(.+?)(?:\s+campaign)?$/);
  if (pr) {
    const camp = repo.find("campaigns").filter((c) => c.state !== "archived").find((c) => c.name.toLowerCase().includes(pr[2].replace(/campaign/, "").trim()));
    if (camp) return { kind: pr[1] === "pause" ? "pause_campaign" : "resume_campaign", summary: `${pr[1] === "pause" ? "Pause" : "Resume"} "${camp.name}". Queued work ${pr[1] === "pause" ? "waits" : "continues"}; nothing is deleted.`, campaignId: camp.id, externalWrites: [] };
  }
  if (/\b(draft|create|plan|make|start)\b/.test(t) && /\bcampaign\b/.test(t)) {
    const brand = repo.find("brands", {}, { orderBy: "createdAt" })[0];
    const topic = (t.match(/(?:draft|create|plan|make|start)\s+(?:a\s+|the\s+)?(?:next week'?s?\s+)?(.+?)\s+campaign/)?.[1] ?? "social").replace(/next week'?s?/, "").trim();
    const accounts = repo.find("connected_accounts", { brandId: brand.id }).filter((a) => !a.demo);
    const nextWeek = /next week/.test(t);
    const ws = repo.get("workspaces", repo.ctx.workspaceId);
    const name = `${topic.replace(/\b\w/g, (m) => m.toUpperCase())} · ${nextWeek ? "week of " + nextMondayNineDubai().slice(0, 10) : "draft"}`;
    return {
      kind: "create_campaign",
      summary: `Create "${name}" for ${brand.name} in ${ws.defaultMode} mode on ${accounts.map((a) => `${a.platform} @${a.handle} (${a.mode.replace("_", " ")})`).join(", ")} and start the Research agent. Nothing publishes without approval.`,
      input: {
        brandId: brand.id, name, objective: `Generate walkthrough requests for ${topic}. Keyword DEMO.`, offer: "Free 15-minute walkthrough", audience: brand.audience, markets: brand.markets,
        languages: brand.languages, channels: accounts.map((a) => a.id), scheduleAt: nextWeek ? nextMondayNineDubai() : null,
      },
      externalWrites: [],
    };
  }
  return { kind: "unknown", summary: "I can draft a campaign, run the demo, pause or resume a campaign, or open a page.", suggestions: ["Draft next week's logistics campaign", "Run the demo", "Pause the same-day delivery campaign", "Open leads"], externalWrites: [] };
}

export function publicAccount(a: ConnectedAccount) {
  const { tokenCiphertext, ...rest } = a;
  return { ...rest, hasToken: !!tokenCiphertext };
}

export function paginate<T>(rows: T[], page = 1, pageSize = 20) {
  const p = Math.max(1, page || 1);
  return { items: rows.slice((p - 1) * pageSize, p * pageSize), page: p, pageSize, total: rows.length, pages: Math.max(1, Math.ceil(rows.length / pageSize)) };
}
