// Campaign pipeline: Research -> Content Engine -> Production -> Approval -> Distribution.
import type { Ctx } from "./context.js";
import { Repo, require as requirePerm } from "./context.js";
import type { Deps, JobContext, JobOutcome } from "./deps.js";
import { beginRun, repoFor } from "./deps.js";
import { AmbiguousTimeoutError, AppError, CredentialsExpiredError, ProviderError } from "./errors.js";
import { enqueue } from "./queue.js";
import { BriefDraftV1, ContentDraftV1, parseOrThrow } from "./schemas.js";
import { UniqueViolation } from "./store.js";
import type {
  Approval, Brand, Campaign, CampaignState, ChannelCopy, Check, ConnectedAccount, ContentVersion, MediaAsset, Publication, ScriptScene,
} from "./types.js";
import { isoNow, sha256Hex, stableStringify, uid } from "./util.js";
import { RULES, formatPost } from "./formatting.js";

// ------------------------------------------------------------------ helpers
export function campaignLink(brand: Brand, campaign: Campaign, account: Pick<ConnectedAccount, "platform" | "id">, content?: string): string {
  const u = new URL(brand.landingUrl);
  u.searchParams.set("utm_source", account.platform);
  u.searchParams.set("utm_medium", "social");
  u.searchParams.set("utm_campaign", campaign.slug);
  u.searchParams.set("utm_content", content ?? account.id);
  return u.toString();
}

function srtTime(sec: number) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},000`;
}

export function buildSrt(scenes: ScriptScene[], text: (s: ScriptScene) => string): string {
  let t = 0;
  return scenes
    .map((s, i) => {
      const line = `${i + 1}\n${srtTime(t)} --> ${srtTime(t + s.durationSec)}\n${text(s)}\n`;
      t += s.durationSec;
      return line;
    })
    .join("\n");
}

export function approvalFingerprint(contentVersionId: string, mediaAssetIds: string[], accountIds: string[]): string {
  return sha256Hex(stableStringify({ c: contentVersionId, m: [...mediaAssetIds].sort(), a: [...accountIds].sort() }));
}

/** Imported or scraped text is untrusted: strip control characters and cap length before storing or prompting. */
export function sanitizeUntrusted(s: string, max = 1200): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max);
}

export function latestContent(repo: Repo, campaignId: string): ContentVersion | null {
  return repo.find("content_versions", { campaignId }, { orderBy: "version", desc: true, limit: 1 })[0] ?? null;
}

export function currentMedia(repo: Repo, contentVersionId: string): MediaAsset[] {
  const all = repo.find("media_assets", { contentVersionId }, { orderBy: "version", desc: true });
  if (!all.length) return [];
  const v = all[0].version;
  return all.filter((m) => m.version === v);
}

function setState(repo: Repo, campaign: Campaign, state: CampaignState, step: string | null) {
  if (campaign.state === state && campaign.currentStep === step) return campaign;
  repo.audit("campaign.state", "campaign", campaign.id, { from: campaign.state, to: state, step }, campaign.id, campaign.demo);
  return repo.update("campaigns", campaign.id, { state, currentStep: step });
}

function addSpend(repo: Repo, campaign: Campaign, minor: number) {
  if (minor > 0) repo.update("campaigns", campaign.id, { spendMinor: campaign.spendMinor + minor });
}

/** Spend guard for automated mode: over the brand cap pauses the campaign and routes to an operator. */
function spendGuard(repo: Repo, campaign: Campaign, brand: Brand): boolean {
  if (brand.spendCapMinor > 0 && campaign.spendMinor >= brand.spendCapMinor) {
    repo.update("campaigns", campaign.id, { paused: true, currentStep: "Paused: model spend cap reached. Raise the cap or resume manually." });
    repo.audit("campaign.paused_spend_cap", "campaign", campaign.id, { spendMinor: campaign.spendMinor, capMinor: brand.spendCapMinor }, campaign.id, campaign.demo);
    return false;
  }
  return true;
}

const STAGE_JOB: Record<string, { type: string; agent: "research" | "content" | "production"; state: CampaignState }> = {
  research: { type: "research.brief", agent: "research", state: "researching" },
  content: { type: "content.package", agent: "content", state: "writing" },
  production: { type: "production.render", agent: "production", state: "producing" },
};

export function enqueueStage(repo: Repo, campaign: Campaign, stage: "research" | "content" | "production", payload: Record<string, unknown> = {}) {
  const spec = STAGE_JOB[stage];
  const n = repo.count("agent_runs", { campaignId: campaign.id, stage: spec.type }) + repo.count("jobs", { campaignId: campaign.id, type: spec.type, status: "queued" });
  const { job } = enqueue(repo, {
    queue: "pipeline",
    type: spec.type,
    payload: { campaignId: campaign.id, ...payload },
    idempotencyKey: `${spec.type}:${campaign.id}:${n + 1}`,
    campaignId: campaign.id,
  });
  setState(repo, repo.get("campaigns", campaign.id), spec.state, `Queued: ${stage}`);
  return job;
}

function nextAuto(campaign: Campaign) {
  return campaign.mode !== "manual";
}

// ------------------------------------------------------------------ services
export function startCampaign(deps: Deps, ctx: Ctx, campaignId: string) {
  requirePerm(ctx, "campaign.run");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const c = repo.get("campaigns", campaignId);
    if (c.state === "archived") throw new AppError("conflict", "Archived campaigns cannot run");
    if (!["draft", "failed"].includes(c.state)) throw new AppError("conflict", `Campaign is already ${c.state}; rerun a single stage instead`);
    repo.audit("campaign.started", "campaign", c.id, { mode: c.mode }, c.id, c.demo);
    return enqueueStage(repo, c, "research");
  });
}

/** Regenerate one stage. Prior versions are kept; affected approvals are invalidated downstream. */
export function rerunStage(deps: Deps, ctx: Ctx, campaignId: string, stage: "research" | "content" | "production", feedback?: string) {
  requirePerm(ctx, stage === "research" ? "campaign.run" : "artifact.edit");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const c = repo.get("campaigns", campaignId);
    if (c.state === "archived") throw new AppError("conflict", "Archived campaigns cannot run");
    if (stage !== "research" && !repo.count("briefs", { campaignId })) throw new AppError("conflict", "Run research first");
    if (stage === "production" && !latestContent(repo, campaignId)) throw new AppError("conflict", "Generate content first");
    repo.audit("stage.rerun_requested", "campaign", c.id, { stage, feedback: feedback ?? null }, c.id, c.demo);
    return enqueueStage(repo, c, stage, { feedback: feedback ?? null, single: true });
  });
}

// ------------------------------------------------------------------ handlers
export async function handleResearch({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const campaign = repo.get("campaigns", job.payload.campaignId as string);
  if (campaign.paused) return { defer: { ms: 60_000, reason: "Campaign paused" } };
  const brand = repo.get("brands", campaign.brandId);
  if (!spendGuard(repo, campaign, brand)) return { defer: { ms: 300_000, reason: "Spend cap reached" } };
  setState(repo, campaign, "researching", "Research agent: gathering sources");
  const run = beginRun(repo, campaign, "research", job.type, { market: campaign.markets, audience: campaign.audience }, job.id, job.attempts - 1);
  try {
    const since = new Date(deps.ports.clock.now() - 14 * 86400000).toISOString();
    const raw = await deps.ports.sourceFeed.fetch({ topic: campaign.objective.split(/[.,]/)[0].slice(0, 60), market: campaign.markets.join(", "), audience: campaign.audience, since });
    const items = raw.slice(0, 20).map((s) => ({ ...s, title: sanitizeUntrusted(s.title, 300), excerpt: sanitizeUntrusted(s.excerpt), publisher: sanitizeUntrusted(s.publisher, 120) }));
    const experiments = brand.pendingExperimentIds.map((id) => repo.maybe("experiments", id)).filter((e): e is NonNullable<typeof e> => !!e && e.status === "accepted");
    const { draft, usage } = await deps.ports.llm.brief({ brand, campaign, sources: items, experiments });
    const valid = parseOrThrow(BriefDraftV1, draft, "Research brief (brief.v1)");
    const out = repo.tx(() => {
      const version = repo.count("briefs", { campaignId: campaign.id }) + 1;
      const retrievedAt = isoNow();
      const sourceRows = items.map((s) =>
        repo.insert("research_sources", { campaignId: campaign.id, briefId: null, url: s.url, title: s.title, publisher: s.publisher, publishedAt: s.publishedAt, retrievedAt, excerpt: s.excerpt, kind: s.kind, authorized: true }),
      );
      const expSources = experiments.map((e) =>
        repo.insert("research_sources", { campaignId: campaign.id, briefId: null, url: `intelsity://experiments/${e.id}`, title: `Accepted experiment from campaign ${e.sourceCampaignId}`, publisher: "Pulse7 Analytics", publishedAt: e.updatedAt, retrievedAt, excerpt: `${e.hypothesis} (n=${e.sampleSize} ${e.denominator}, confidence ${e.confidence})`, kind: "experiment", authorized: true }),
      );
      const sid = (i: number) => sourceRows[Math.min(Math.max(0, i), sourceRows.length - 1)]?.id ?? "";
      const brief = repo.insert("briefs", {
        campaignId: campaign.id,
        version,
        schemaVersion: "brief.v1",
        market: valid.market,
        targetAudience: valid.targetAudience,
        summary: valid.summary,
        trends: valid.trends.map((t) => ({ topic: t.topic, score: t.score, evidenceSourceIds: t.evidence.map(sid) })),
        outliers: valid.outliers.map((o) => ({ account: o.account, post: o.post, multiple: o.multiple, sourceId: sid(o.evidence) })),
        commentThemes: valid.commentThemes.map((c) => ({ theme: c.theme, share: c.share, sourceId: sid(c.evidence) })),
        hookPatterns: valid.hookPatterns,
        hypotheses: valid.hypotheses,
        appliedExperimentIds: experiments.map((e) => e.id),
        confidence: valid.confidence,
        model: usage.model,
      });
      for (const s of [...sourceRows, ...expSources]) repo.update("research_sources", s.id, { briefId: brief.id });
      for (const e of experiments) repo.update("experiments", e.id, { status: "applied", appliedToCampaignId: campaign.id });
      if (experiments.length) {
        repo.update("brands", brand.id, { pendingExperimentIds: brand.pendingExperimentIds.filter((id) => !experiments.some((e) => e.id === id)) });
        repo.update("campaigns", campaign.id, { experimentIds: [...campaign.experimentIds, ...experiments.map((e) => e.id)] });
      }
      addSpend(repo, repo.get("campaigns", campaign.id), usage.costMinor);
      run.finish("succeeded", { briefId: brief.id, version, sources: sourceRows.length, confidence: brief.confidence, model: usage.model }, usage.costMinor);
      repo.audit("brief.created", "brief", brief.id, { version, sources: sourceRows.length }, campaign.id, campaign.demo);
      const fresh = repo.get("campaigns", campaign.id);
      if (nextAuto(fresh) && !job.payload.single) enqueueStage(repo, fresh, "content");
      else setState(repo, fresh, "researching", job.payload.single ? "Brief regenerated. Regenerate content to use it." : "Brief ready. Start the Content Engine.");
      return { briefId: brief.id, version };
    });
    return { result: out };
  } catch (e) {
    run.finish("failed", {}, 0, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

function runChecks(brand: Brand, claims: string[], captions: string[], disclosures: string[]): Check[] {
  const checks: Check[] = [];
  const allowed = brand.allowedClaims.map((c) => c.toLowerCase());
  for (const claim of claims) {
    const ok = allowed.some((a) => a.includes(claim.toLowerCase()) || claim.toLowerCase().includes(a));
    checks.push({ id: uid("chk"), kind: "claim", status: ok ? "pass" : "fail", message: ok ? `Claim matches an allowed claim: "${claim}"` : `Claim is not on the brand's allowed list: "${claim}"`, resolved: ok });
  }
  const text = captions.join(" \n ").toLowerCase();
  const banned = brand.bannedPhrases.filter((b) => text.includes(b.toLowerCase()));
  checks.push({ id: uid("chk"), kind: "banned_phrase", status: banned.length ? "fail" : "pass", message: banned.length ? `Banned phrases found: ${banned.join(", ")}` : "No banned phrases", resolved: !banned.length });
  checks.push({ id: uid("chk"), kind: "brand_voice", status: /!!|\b(guaranteed|best ever|#1)\b/i.test(text) ? "warn" : "pass", message: /!!|\b(guaranteed|best ever|#1)\b/i.test(text) ? "Tone is more aggressive than the brand voice" : `Matches voice: ${brand.voice.slice(0, 60)}`, resolved: true });
  checks.push({ id: uid("chk"), kind: "disclosure", status: disclosures.length ? "pass" : "warn", message: disclosures.length ? `Disclosures attached: ${disclosures.join("; ")}` : "No disclosure configured for AI-assisted content", resolved: true });
  return checks;
}

export async function handleContent({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const campaign = repo.get("campaigns", job.payload.campaignId as string);
  if (campaign.paused) return { defer: { ms: 60_000, reason: "Campaign paused" } };
  const brand = repo.get("brands", campaign.brandId);
  if (!spendGuard(repo, campaign, brand)) return { defer: { ms: 300_000, reason: "Spend cap reached" } };
  const brief = repo.find("briefs", { campaignId: campaign.id }, { orderBy: "version", desc: true, limit: 1 })[0];
  if (!brief) throw new AppError("conflict", "No research brief");
  setState(repo, campaign, "writing", "Content Engine: writing hooks, script and captions");
  const accounts = campaign.channels.map((id) => repo.get("connected_accounts", id));
  const run = beginRun(repo, campaign, "content", job.type, { briefId: brief.id, channels: accounts.map((a) => a.platform) }, job.id, job.attempts - 1);
  try {
    const platforms = [...new Set(accounts.map((a) => a.platform))];
    const briefDraft = {
      summary: brief.summary, market: brief.market, targetAudience: brief.targetAudience,
      trends: brief.trends.map((t) => ({ topic: t.topic, score: t.score, evidence: [0] })),
      outliers: brief.outliers.map((o) => ({ ...o, evidence: 0 })), commentThemes: brief.commentThemes.map((c) => ({ ...c, evidence: 0 })),
      hookPatterns: brief.hookPatterns, hypotheses: brief.hypotheses, confidence: brief.confidence,
    };
    const { draft, usage } = await deps.ports.llm.content({ brand, campaign, brief: briefDraft, platforms, feedback: (job.payload.feedback as string) || undefined });
    const valid = parseOrThrow(ContentDraftV1, draft, "Content package (content.v1)");
    if (valid.selectedHook >= valid.hooks.length) throw new AppError("validation_failed", "selectedHook out of range");
    const out = repo.tx(() => {
      const prev = latestContent(repo, campaign.id);
      const version = (prev?.version ?? 0) + 1;
      const hooks = valid.hooks.map((h) => ({ id: uid("hook"), ...h }));
      const channelCopy: ChannelCopy[] = accounts.map((a) => {
        const cap = valid.captions.find((c) => c.platform === a.platform) ?? valid.captions[0];
        return { accountId: a.id, platform: a.platform, caption: { en: cap.en, ...(cap.ar ? { ar: cap.ar } : {}) }, title: cap.title ?? undefined, hashtags: cap.hashtags, cta: cap.cta, link: campaignLink(brand, campaign, a) };
      });
      const disclosures = [...brand.disclosures];
      const sources = repo.find("research_sources", { briefId: brief.id }).map((s) => s.url);
      const content = repo.insert("content_versions", {
        campaignId: campaign.id, briefId: brief.id, version, schemaVersion: "content.v1", hooks, selectedHookId: hooks[valid.selectedHook].id,
        script: valid.script.map((s) => ({ id: uid("scn"), ...s })), channelCopy, sources, disclosures,
        checks: [...runChecks(brand, valid.claims, channelCopy.flatMap((c) => [c.caption.en, c.caption.ar ?? ""]), disclosures), ...formatChecks({ channelCopy, disclosures }, campaign)],
        editedBy: null, supersededBy: null, model: usage.model,
      });
      if (prev) repo.update("content_versions", prev.id, { supersededBy: content.id });
      invalidateApprovals(repo, campaign.id, content.id, "New content version generated");
      addSpend(repo, repo.get("campaigns", campaign.id), usage.costMinor);
      run.finish("succeeded", { contentVersionId: content.id, version, hooks: hooks.length, checks: content.checks.filter((c) => c.status !== "pass").length }, usage.costMinor);
      repo.audit("content.created", "content_version", content.id, { version }, campaign.id, campaign.demo);
      const fresh = repo.get("campaigns", campaign.id);
      if (nextAuto(fresh)) enqueueStage(repo, fresh, "production");
      else setState(repo, fresh, "writing", "Content package ready. Start Production.");
      return { contentVersionId: content.id, version };
    });
    return { result: out };
  } catch (e) {
    run.finish("failed", {}, 0, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** Any approval not tied to the given (current) content version, or whose fingerprint changed, stops being valid. */
export function invalidateApprovals(repo: Repo, campaignId: string, keepContentVersionId: string | null, reason: string) {
  for (const a of repo.find("approvals", { campaignId })) {
    if (a.status !== "pending" && a.status !== "approved") continue;
    if (keepContentVersionId && a.contentVersionId === keepContentVersionId) continue;
    repo.update("approvals", a.id, { status: "invalidated", note: reason });
    repo.audit("approval.invalidated", "approval", a.id, { reason }, campaignId);
    for (const p of repo.find("publications", { campaignId, approvalId: a.id })) {
      if (p.status === "scheduled") repo.update("publications", p.id, { status: "cancelled", lastError: `Approval invalidated: ${reason}` });
    }
  }
}

export async function handleProduction({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const campaign = repo.get("campaigns", job.payload.campaignId as string);
  if (campaign.paused) return { defer: { ms: 60_000, reason: "Campaign paused" } };
  const brand = repo.get("brands", campaign.brandId);
  const content = latestContent(repo, campaign.id);
  if (!content) throw new AppError("conflict", "No content version");
  setState(repo, campaign, "producing", "Production: storyboard, voiceover, subtitles and render");
  const run = beginRun(repo, campaign, "production", job.type, { contentVersionId: content.id }, job.id, job.attempts - 1);
  try {
    const hook = content.hooks.find((h) => h.id === content.selectedHookId)?.text ?? content.hooks[0].text;
    const vo = await Promise.all(content.script.map((s) => deps.ports.tts.synthesize({ text: s.voiceover, lang: "en", voice: "brand-default" })));
    const srtEn = buildSrt(content.script, (s) => s.onScreen);
    const arCaption = content.channelCopy.find((c) => c.caption.ar)?.caption.ar ?? null;
    const srtAr = arCaption && campaign.languages.includes("ar") ? buildSrt(content.script, (s) => (s === content.script[content.script.length - 1] ? arCaption.slice(0, 80) : `${s.onScreen}`)) : null;
    const version = repo.count("media_assets", { contentVersionId: content.id, kind: "thumbnail" }) + 1;
    const out = await deps.ports.renderer.render({ campaignId: campaign.id, version, brand, scenes: content.script, hook, width: 1080, height: 1920, srtEn, srtAr });
    const totalSec = content.script.reduce((n, s) => n + s.durationSec, 0);
    const provenance = [
      { source: "Pulse7 generated graphics (brand palette)", license: "Owned by workspace", generatedBy: out.renderer },
      { source: deps.ports.tts.name, license: vo[0]?.license ?? "n/a", generatedBy: "voiceover" },
      { source: "Font: Inter / DejaVu Sans", license: "SIL OFL / Bitstream Vera license", generatedBy: "typography" },
    ];
    const result = repo.tx(() => {
      const assets: MediaAsset[] = [];
      const base = { campaignId: campaign.id, contentVersionId: content.id, version, renderer: out.renderer, provenance, rights: { cleared: true, notes: "All elements generated or licensed for commercial use; no third-party music." } };
      const issues: string[] = [];
      if (out.video) {
        if (out.video.width !== 1080 || out.video.height !== 1920) issues.push(`Expected 1080x1920, got ${out.video.width}x${out.video.height}`);
        if (out.video.durationSec < 3 || out.video.durationSec > 90) issues.push(`Duration ${out.video.durationSec}s outside 3-90s Reels/Shorts window`);
        assets.push(repo.insert("media_assets", { ...base, kind: "video", url: out.video.url, mime: out.video.mime, width: out.video.width, height: out.video.height, durationSec: out.video.durationSec, bytes: out.video.bytes, validation: { ok: !issues.length, issues } }));
      }
      assets.push(repo.insert("media_assets", { ...base, kind: "thumbnail", url: out.thumbnail.url, mime: out.thumbnail.mime, width: out.thumbnail.width, height: out.thumbnail.height, durationSec: null, bytes: out.thumbnail.bytes, validation: { ok: true, issues: [] } }));
      assets.push(repo.insert("media_assets", { ...base, kind: "storyboard", url: out.storyboard.url, mime: out.storyboard.mime, width: null, height: null, durationSec: totalSec, bytes: null, validation: { ok: true, issues: [] } }));
      for (const s of out.subtitles) assets.push(repo.insert("media_assets", { ...base, kind: s.lang === "ar" ? "subtitles_ar" : "subtitles_en", url: s.url, mime: "application/x-subrip", width: null, height: null, durationSec: totalSec, bytes: null, validation: { ok: true, issues: [] } }));
      if (!out.video) issues.push("Preview render only (no video file). Server mode renders MP4 with FFmpeg.");
      run.finish("succeeded", { assets: assets.map((a) => a.kind), version, renderer: out.renderer, validation: issues }, 0);
      repo.audit("media.rendered", "media", assets[0].id, { version, renderer: out.renderer }, campaign.id, campaign.demo);
      const approval = requestApproval(repo, repo.get("campaigns", campaign.id), content, assets);
      return { mediaVersion: version, approvalId: approval.id, approvalStatus: approval.status };
    });
    return { result };
  } catch (e) {
    run.finish("failed", {}, 0, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

export function requestApproval(repo: Repo, campaign: Campaign, content: ContentVersion, media: MediaAsset[]): Approval {
  invalidateApprovals(repo, campaign.id, null, "Superseded by a new media package");
  const accountIds = [...campaign.channels];
  const mediaIds = media.map((m) => m.id);
  const approval = repo.insert("approvals", {
    campaignId: campaign.id, contentVersionId: content.id, mediaAssetIds: mediaIds, accountIds,
    fingerprint: approvalFingerprint(content.id, mediaIds, accountIds), status: "pending", decidedBy: null, decidedAt: null, note: "", automatic: false,
  });
  setState(repo, campaign, "awaiting_approval", "Waiting for approval of the exact content, media and accounts");
  repo.audit("approval.requested", "approval", approval.id, { contentVersion: content.version }, campaign.id, campaign.demo);
  const blocking = content.checks.filter((c) => c.status === "fail" && !c.resolved);
  const mediaOk = media.every((m) => m.validation.ok || m.kind !== "video");
  if (campaign.mode === "automated" && !campaign.pauseAtApproval) {
    if (!blocking.length && mediaOk) return decide(repo, approval, "approved", campaign.demo ? "Demo: auto-approved by automated policy (all checks pass)" : "Automated policy: all checks pass", true);
    repo.audit("approval.routed_to_operator", "approval", approval.id, { reason: blocking.map((b) => b.message) }, campaign.id, campaign.demo);
    repo.update("campaigns", campaign.id, { currentStep: "Exception: unresolved checks need an operator" });
  }
  return approval;
}

function decide(repo: Repo, approval: Approval, decision: "approved" | "rejected", note: string, automatic: boolean): Approval {
  const updated = repo.update("approvals", approval.id, { status: decision, decidedBy: automatic ? "policy:automated" : repo.ctx.userName, decidedAt: isoNow(), note, automatic });
  repo.audit(`approval.${decision}`, "approval", approval.id, { note, automatic }, approval.campaignId);
  const campaign = repo.get("campaigns", approval.campaignId);
  if (decision === "approved") schedulePublications(repo, campaign, updated);
  else setState(repo, campaign, "awaiting_approval", "Rejected. Edit the content or regenerate a stage.");
  return updated;
}

export function decideApproval(deps: Deps, ctx: Ctx, approvalId: string, decision: "approved" | "rejected", note: string) {
  requirePerm(ctx, "approval.decide");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const approval = repo.get("approvals", approvalId);
    if (approval.status !== "pending") throw new AppError("conflict", `Approval is ${approval.status}`);
    const content = latestContent(repo, approval.campaignId);
    const media = content ? currentMedia(repo, content.id) : [];
    const campaign = repo.get("campaigns", approval.campaignId);
    const fp = content ? approvalFingerprint(content.id, media.map((m) => m.id), campaign.channels) : "";
    if (fp !== approval.fingerprint) {
      repo.update("approvals", approval.id, { status: "invalidated", note: "Content, media or target accounts changed after the request" });
      throw new AppError("approval_stale", "This approval no longer matches the current content, media and accounts. Review the new version.");
    }
    if (decision === "approved") {
      const blocking = content!.checks.filter((c) => c.status === "fail" && !c.resolved);
      if (blocking.length) throw new AppError("approval_required", "Resolve failing checks before approving", { checks: blocking.map((b) => b.message) });
    }
    return decide(repo, approval, decision, note, false);
  });
}

/** Operator edit creates a new content version (keeping the old one) and invalidates approvals. */
export function editContent(deps: Deps, ctx: Ctx, contentVersionId: string, edit: { selectedHookId?: string; hooks?: { id: string; text: string }[]; script?: ScriptScene[]; captions?: { accountId: string; en: string; ar?: string }[]; resolveCheckIds?: string[] }) {
  requirePerm(ctx, "artifact.edit");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const cur = repo.get("content_versions", contentVersionId);
    const latest = latestContent(repo, cur.campaignId)!;
    if (latest.id !== cur.id) throw new AppError("conflict", `Version ${cur.version} is not the latest (v${latest.version}). Edit the latest version.`);
    const campaign = repo.get("campaigns", cur.campaignId);
    const brand = repo.get("brands", campaign.brandId);
    const hooks = cur.hooks.map((h) => ({ ...h, text: edit.hooks?.find((e) => e.id === h.id)?.text ?? h.text }));
    const channelCopy = cur.channelCopy.map((c) => {
      const e = edit.captions?.find((x) => x.accountId === c.accountId);
      return e ? { ...c, caption: { en: e.en, ...(e.ar !== undefined ? { ar: e.ar } : c.caption.ar ? { ar: c.caption.ar } : {}) } } : c;
    });
    const script = edit.script ?? cur.script;
    const textChanged = JSON.stringify(channelCopy) !== JSON.stringify(cur.channelCopy);
    let checks = textChanged ? [...runChecks(brand, cur.checks.filter((c) => c.kind === "claim").map((c) => c.message.replace(/^.*"(.*)"$/, "$1")), channelCopy.flatMap((c) => [c.caption.en, c.caption.ar ?? ""]), cur.disclosures), ...formatChecks({ channelCopy, disclosures: cur.disclosures }, campaign)] : cur.checks;
    if (edit.resolveCheckIds?.length) checks = checks.map((c) => (edit.resolveCheckIds!.includes(c.id) ? { ...c, resolved: true, message: `${c.message} (resolved by ${ctx.userName})` } : c));
    const next = repo.insert("content_versions", {
      ...cur, id: uid("cont"), version: cur.version + 1, hooks, selectedHookId: edit.selectedHookId ?? cur.selectedHookId, script, channelCopy, checks, editedBy: ctx.userName, supersededBy: null,
    } as Omit<ContentVersion, "workspaceId" | "createdAt" | "updatedAt">);
    repo.update("content_versions", cur.id, { supersededBy: next.id });
    invalidateApprovals(repo, campaign.id, null, `Edited by ${ctx.userName} (v${next.version})`);
    repo.audit("content.edited", "content_version", next.id, { from: cur.version, to: next.version }, campaign.id, campaign.demo);
    const visualChange = edit.script || edit.selectedHookId;
    const media = currentMedia(repo, cur.id);
    if (visualChange || !media.length) enqueueStage(repo, campaign, "production", { single: true });
    else {
      // Copy-only change: reuse rendered media, but approval must cover the new version.
      const carried = media.map((m) => repo.insert("media_assets", { ...m, id: uid("medi"), contentVersionId: next.id } as Omit<MediaAsset, "workspaceId" | "createdAt" | "updatedAt">));
      requestApproval(repo, repo.get("campaigns", campaign.id), next, carried);
    }
    return next;
  });
}

// ------------------------------------------------------------------ distribution
export function schedulePublications(repo: Repo, campaign: Campaign, approval: Approval) {
  const at = campaign.scheduleAt && campaign.scheduleAt > isoNow() ? campaign.scheduleAt : isoNow();
  for (const accountId of approval.accountIds) {
    const account = repo.get("connected_accounts", accountId);
    const key = `pub:${campaign.id}:${approval.contentVersionId}:${accountId}`;
    try {
      repo.insert("publications", {
        campaignId: campaign.id, accountId, platform: account.platform, contentVersionId: approval.contentVersionId, approvalId: approval.id, status: "scheduled",
        scheduledAt: at, publishedAt: null, externalPostId: null, url: null, attempts: 0, lastError: null, idempotencyKey: key, dryRun: account.mode === "dry_run",
      });
    } catch (e) {
      if (!(e instanceof UniqueViolation)) throw e; // already scheduled for this exact version + account
    }
  }
  setState(repo, campaign, "scheduled", `Scheduled for ${at}`);
}

export function schedulerTick(deps: Deps): number {
  const now = new Date(deps.ports.clock.now()).toISOString();
  let n = 0;
  for (const p of deps.store.find("publications", { status: "scheduled" })) {
    if (p.scheduledAt > now) continue;
    const repo = new Repo(deps.store, { workspaceId: p.workspaceId, userId: "system:scheduler", userName: "Scheduler", role: "owner", brandIds: null, traceId: p.traceId ?? uid("trc") });
    const { created } = enqueue(repo, { queue: "publish", type: "distribution.publish", payload: { publicationId: p.id }, idempotencyKey: `publish:${p.id}:r${p.attempts}`, campaignId: p.campaignId, accountId: p.accountId, maxAttempts: 4 });
    if (created) n++;
  }
  return n;
}

export function recomputeCampaignState(repo: Repo, campaignId: string) {
  const c = repo.get("campaigns", campaignId);
  if (["archived", "researching", "writing", "producing", "awaiting_approval", "draft"].includes(c.state)) return c;
  const content = latestContent(repo, campaignId);
  const pubs = repo.find("publications", { campaignId, contentVersionId: content?.id }).filter((p) => p.status !== "cancelled");
  if (!pubs.length) return c;
  const st = pubs.map((p) => p.status);
  let state: CampaignState;
  if (st.every((s) => s === "published")) state = "published";
  else if (st.some((s) => s === "publishing" || s === "unknown")) state = "publishing";
  else if (st.some((s) => s === "scheduled")) state = st.some((s) => s === "published") ? "publishing" : "scheduled";
  else if (st.some((s) => s === "published")) state = "partially_failed";
  else state = "failed";
  const step = `${st.filter((s) => s === "published").length}/${st.length} destinations published`;
  return setState(repo, c, state, step);
}

function captionFor(content: ContentVersion, accountId: string, campaign: Campaign) {
  const cc = content.channelCopy.find((c) => c.accountId === accountId)!;
  const f = formatPost(cc.platform, cc, campaign, content.disclosures);
  return { caption: f.text, title: f.title, link: f.link };
}

/** One format check per destination: the exact text each platform will receive must fit its limits. */
export function formatChecks(content: Pick<ContentVersion, "channelCopy" | "disclosures">, campaign: Campaign): Check[] {
  return content.channelCopy.map((cc) => {
    const f = formatPost(cc.platform, cc, campaign, content.disclosures);
    return { id: uid("chk"), kind: "format" as const, status: f.issues.length ? ("fail" as const) : ("pass" as const), message: f.issues.length ? f.issues.join("; ") : `${cc.platform}: ${f.length}/${RULES[cc.platform].maxText} characters as published`, resolved: !f.issues.length };
  });
}

export async function handlePublish({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const pub = repo.get("publications", job.payload.publicationId as string);
  if (pub.status === "published") return { result: { skipped: "already_published", externalPostId: pub.externalPostId } };
  if (["cancelled", "failed", "blocked"].includes(pub.status)) return { result: { skipped: pub.status } };
  const campaign = repo.get("campaigns", pub.campaignId);
  const account = repo.get("connected_accounts", pub.accountId);
  if (campaign.paused) return { defer: { ms: 60_000, reason: "Campaign paused" } };
  if (account.paused) return { defer: { ms: 60_000, reason: `Account ${account.handle} paused` } };
  const approval = repo.get("approvals", pub.approvalId);
  const content = repo.get("content_versions", pub.contentVersionId);
  if (approval.status !== "approved") {
    repo.update("publications", pub.id, { status: "blocked", lastError: `Approval is ${approval.status}` });
    recomputeCampaignState(repo, campaign.id);
    return { result: { blocked: approval.status } };
  }
  const run = beginRun(repo, campaign, "distribution", job.type, { publicationId: pub.id, platform: pub.platform, account: account.handle }, job.id, job.attempts - 1);
  if (account.status !== "connected") {
    repo.update("publications", pub.id, { status: "failed", lastError: "Credentials expired. Reconnect the account, then retry this destination." });
    run.finish("failed", {}, 0, "credentials_expired");
    recomputeCampaignState(repo, campaign.id);
    return { result: { failed: "credentials_expired" } };
  }
  repo.update("publications", pub.id, { status: "publishing", attempts: pub.attempts + (job.attempts > 1 ? 0 : 0) });
  recomputeCampaignState(repo, campaign.id);
  const media = repo.find("media_assets", {}).filter((m) => approval.mediaAssetIds.includes(m.id));
  const { caption, title, link } = captionFor(content, account.id, campaign);
  try {
    let res: { externalPostId: string; url: string; publishedAt: string };
    if (account.mode === "dry_run") {
      res = { externalPostId: `dry_${sha256Hex(pub.idempotencyKey).slice(0, 12)}`, url: `about:dry-run/${account.platform}/${pub.id}`, publishedAt: isoNow() };
    } else {
      res = await deps.ports.social(account).publish({
        account, publication: pub, content, caption, title, link,
        videoUrl: media.find((m) => m.kind === "video")?.url ?? null, thumbnailUrl: media.find((m) => m.kind === "thumbnail")?.url ?? null, idempotencyKey: pub.idempotencyKey,
      });
    }
    repo.tx(() => {
      repo.update("publications", pub.id, { status: "published", externalPostId: res.externalPostId, url: res.url, publishedAt: res.publishedAt, lastError: null });
      run.finish("succeeded", { externalPostId: res.externalPostId, url: res.url, dryRun: account.mode === "dry_run" });
      repo.audit("publication.published", "publication", pub.id, { platform: pub.platform, externalPostId: res.externalPostId, dryRun: account.mode === "dry_run" }, campaign.id, campaign.demo);
      afterPublished(repo, repo.get("publications", pub.id), campaign);
      recomputeCampaignState(repo, campaign.id);
    });
    return { result: { externalPostId: res.externalPostId } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof AmbiguousTimeoutError) {
      repo.tx(() => {
        repo.update("publications", pub.id, { status: "unknown", lastError: msg });
        run.finish("failed", { reconcile: true }, 0, msg);
        enqueue(repo, { queue: "publish", type: "distribution.reconcile", payload: { publicationId: pub.id }, idempotencyKey: `reconcile:${pub.id}:${job.id}`, campaignId: campaign.id, accountId: account.id, runAfter: new Date(Date.now() + 1500).toISOString() });
      });
      return { result: { ambiguous: true, reconcileQueued: true } };
    }
    if (e instanceof CredentialsExpiredError) {
      repo.tx(() => {
        repo.update("connected_accounts", account.id, { status: "expired" });
        repo.update("publications", pub.id, { status: "failed", lastError: msg });
        run.finish("failed", {}, 0, msg);
        repo.audit("account.credentials_expired", "connected_account", account.id, {}, campaign.id, campaign.demo);
        recomputeCampaignState(repo, campaign.id);
      });
      return { result: { failed: "credentials_expired" } };
    }
    if (e instanceof ProviderError && !e.retryable) {
      repo.tx(() => {
        repo.update("publications", pub.id, { status: "failed", lastError: msg });
        run.finish("failed", {}, 0, msg);
        recomputeCampaignState(repo, campaign.id);
      });
      return { result: { failed: msg } };
    }
    // Retryable (429 / network): put back to scheduled; the queue applies Retry-After or backoff.
    const last = job.attempts >= job.maxAttempts;
    repo.update("publications", pub.id, { status: last ? "failed" : "scheduled", lastError: msg });
    run.finish("failed", { willRetry: !last }, 0, msg);
    if (last) recomputeCampaignState(repo, campaign.id);
    throw e;
  }
}

export async function handleReconcile({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const pub = repo.get("publications", job.payload.publicationId as string);
  if (pub.status !== "unknown") return { result: { skipped: pub.status } };
  const account = repo.get("connected_accounts", pub.accountId);
  const campaign = repo.get("campaigns", pub.campaignId);
  const content = repo.get("content_versions", pub.contentVersionId);
  const { caption, title } = captionFor(content, account.id, campaign);
  const found = await deps.ports.social(account).findByIdempotencyKey(account, pub.idempotencyKey, account.platform === "youtube" ? title : caption);
  return repo.tx(() => {
    if (found) {
      repo.update("publications", pub.id, { status: "published", externalPostId: found.externalPostId, url: found.url, publishedAt: found.publishedAt, lastError: null });
      repo.audit("publication.reconciled", "publication", pub.id, { outcome: "found_on_provider", externalPostId: found.externalPostId }, campaign.id, campaign.demo);
      afterPublished(repo, repo.get("publications", pub.id), campaign);
      recomputeCampaignState(repo, campaign.id);
      return { result: { reconciled: "published" } };
    }
    const attempts = pub.attempts + 1;
    repo.update("publications", pub.id, { status: "scheduled", attempts, lastError: "Not found on provider after timeout; retrying" });
    enqueue(repo, { queue: "publish", type: "distribution.publish", payload: { publicationId: pub.id }, idempotencyKey: `publish:${pub.id}:r${attempts}`, campaignId: campaign.id, accountId: account.id, maxAttempts: 4 });
    return { result: { reconciled: "not_found_retry_queued" } };
  });
}

export function retryPublication(deps: Deps, ctx: Ctx, publicationId: string) {
  requirePerm(ctx, "publish");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const pub = repo.get("publications", publicationId);
    if (pub.status === "published") throw new AppError("conflict", "Already published; a second post was not created");
    if (pub.status !== "failed") throw new AppError("conflict", `Only failed destinations can be retried (status is ${pub.status})`);
    const account = repo.get("connected_accounts", pub.accountId);
    if (account.status !== "connected") throw new AppError("credentials_expired", "Reconnect the account before retrying");
    const approval = repo.get("approvals", pub.approvalId);
    if (approval.status !== "approved") throw new AppError("approval_stale", "The approval for this version is no longer valid");
    const attempts = pub.attempts + 1;
    const updated = repo.update("publications", pub.id, { status: "scheduled", scheduledAt: isoNow(), attempts, lastError: null });
    enqueue(repo, { queue: "publish", type: "distribution.publish", payload: { publicationId: pub.id }, idempotencyKey: `publish:${pub.id}:r${attempts}`, campaignId: pub.campaignId, accountId: pub.accountId, maxAttempts: 4 });
    repo.audit("publication.retry", "publication", pub.id, { attempts }, pub.campaignId);
    recomputeCampaignState(repo, pub.campaignId);
    return updated;
  });
}

/** Follow-up work once a destination is live: metrics ingestion and, for the demo, the scripted inbound comment. */
function afterPublished(repo: Repo, pub: Publication, campaign: Campaign) {
  enqueue(repo, { queue: "analytics", type: "analytics.ingest", payload: { publicationId: pub.id }, idempotencyKey: `metrics:${pub.id}:1`, campaignId: campaign.id, runAfter: new Date(Date.now() + (campaign.demo ? 500 : 3600_000)).toISOString() });
  if (campaign.demo && pub.platform === "instagram") {
    enqueue(repo, { queue: "engagement", type: "demo.inbound", payload: { publicationId: pub.id }, idempotencyKey: `demo-inbound:${pub.id}`, campaignId: campaign.id, runAfter: new Date(Date.now() + 300).toISOString() });
  }
}
