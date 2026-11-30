// Analytics: metric ingestion, campaign reports, attribution and experiment feedback to Research.
import type { Ctx } from "./context.js";
import { Repo, require as requirePerm } from "./context.js";
import type { Deps, JobContext, JobOutcome } from "./deps.js";
import { beginRun, repoFor } from "./deps.js";
import { AppError } from "./errors.js";
import { enqueue } from "./queue.js";
import type { Experiment, MetricSnapshot, Platform } from "./types.js";
import { isoNow } from "./util.js";

export async function handleIngest({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const pub = repo.get("publications", job.payload.publicationId as string);
  if (pub.status !== "published") return { result: { skipped: pub.status } };
  const account = repo.get("connected_accounts", pub.accountId);
  const campaign = repo.get("campaigns", pub.campaignId);
  const run = beginRun(repo, campaign, "analytics", job.type, { publicationId: pub.id }, job.id, job.attempts - 1);
  let snap: Pick<MetricSnapshot, "metrics" | "missing">;
  if (pub.dryRun) {
    snap = { metrics: { impressions: null, reach: null, views: null, likes: null, comments: null, shares: null, saves: null, linkClicks: null, avgWatchPct: null }, missing: [{ metric: "all", reason: "Dry-run publication: nothing was posted, so there are no platform metrics" }] };
  } else snap = await deps.ports.social(account).metrics({ account, publication: pub });
  const row = repo.tx(() => {
    const s = repo.insert("metric_snapshots", { campaignId: campaign.id, publicationId: pub.id, platform: pub.platform, capturedAt: isoNow(), metrics: snap.metrics, missing: snap.missing, source: account.mode === "live" ? "provider" : "fixture" });
    enqueue(repo, { queue: "analytics", type: "analytics.report", payload: { campaignId: campaign.id }, idempotencyKey: `report:${campaign.id}:${isoNow().slice(0, 13)}:${repo.count("metric_snapshots", { campaignId: campaign.id })}`, campaignId: campaign.id, runAfter: new Date(Date.now() + 400).toISOString() });
    return s;
  });
  run.finish("succeeded", { snapshotId: row.id, missing: snap.missing.map((m) => m.metric) });
  return { result: { snapshotId: row.id } };
}

type Num = number | null;
const sum = (xs: Num[]) => (xs.some((x) => x !== null) ? xs.reduce<number>((a, b) => a + (b ?? 0), 0) : null);

export function latestSnapshots(repo: Repo, campaignId: string): MetricSnapshot[] {
  const all = repo.find("metric_snapshots", { campaignId }, { orderBy: "capturedAt", desc: true });
  const seen = new Set<string>();
  return all.filter((s) => (seen.has(s.publicationId) ? false : (seen.add(s.publicationId), true)));
}

export interface CampaignReport {
  campaignId: string;
  name: string;
  generatedAt: string;
  freshness: string | null;
  engagement: { impressions: Num; reach: Num; views: Num; interactions: Num; engagementRate: Num; linkClicks: Num };
  byPlatform: { platform: Platform; publicationId: string; views: Num; engagementRate: Num; avgWatchPct: Num; missing: { metric: string; reason: string }[]; capturedAt: string }[];
  funnel: { conversations: number; qualifiedLeads: number; meetings: number; pipeline: { currency: string; minor: number }[]; collected: { currency: string; minor: number }[] };
  attributionRule: string;
  missingMetrics: { platform: Platform; metric: string; reason: string }[];
}

export function campaignReport(repo: Repo, campaignId: string): CampaignReport {
  const c = repo.get("campaigns", campaignId);
  const snaps = latestSnapshots(repo, campaignId);
  const interactions = (s: MetricSnapshot) => sum([s.metrics.likes, s.metrics.comments, s.metrics.shares, s.metrics.saves]);
  const rate = (i: Num, v: Num) => (i !== null && v ? Math.round((i / v) * 10000) / 100 : null);
  const views = sum(snaps.map((s) => s.metrics.views));
  const inter = sum(snaps.map(interactions));
  const leads = repo.find("leads", { sourceCampaignId: campaignId }).filter((l) => l.stage !== "unqualified");
  const opps = repo.find("opportunities", { campaignId });
  const byCurrency = (pick: (o: (typeof opps)[number]) => number) => {
    const m = new Map<string, number>();
    for (const o of opps) m.set(o.currency, (m.get(o.currency) ?? 0) + pick(o)); // never sum across currencies
    return [...m].map(([currency, minor]) => ({ currency, minor }));
  };
  return {
    campaignId, name: c.name, generatedAt: isoNow(), freshness: snaps.length ? snaps.map((s) => s.capturedAt).sort()[0] : null,
    engagement: { impressions: sum(snaps.map((s) => s.metrics.impressions)), reach: sum(snaps.map((s) => s.metrics.reach)), views, interactions: inter, engagementRate: rate(inter, views), linkClicks: sum(snaps.map((s) => s.metrics.linkClicks)) },
    byPlatform: snaps.map((s) => ({ platform: s.platform, publicationId: s.publicationId, views: s.metrics.views, engagementRate: rate(interactions(s), s.metrics.views), avgWatchPct: s.metrics.avgWatchPct, missing: s.missing, capturedAt: s.capturedAt })),
    funnel: {
      conversations: repo.count("conversations", { campaignId }),
      qualifiedLeads: leads.filter((l) => l.stage !== "new").length,
      meetings: repo.find("meetings", { campaignId, status: "confirmed" }).length,
      pipeline: byCurrency((o) => (o.stage === "open" ? o.valueMinor : 0)),
      collected: byCurrency((o) => o.collectedMinor),
    },
    attributionRule: "Last social touch before booking, matched by UTM campaign link or the post the comment/DM was on",
    missingMetrics: snaps.flatMap((s) => s.missing.map((m) => ({ platform: s.platform, ...m }))),
  };
}

export async function handleReport({ repo, job }: JobContext): Promise<JobOutcome> {
  const campaign = repo.get("campaigns", job.payload.campaignId as string);
  const run = beginRun(repo, campaign, "analytics", job.type, { campaignId: campaign.id }, job.id);
  const report = campaignReport(repo, campaign.id);
  const exp = proposeExperiment(repo, campaign.id, report);
  run.finish("succeeded", { experimentId: exp?.id ?? null, platforms: report.byPlatform.length, views: report.engagement.views });
  return { result: { experimentId: exp?.id ?? null } };
}

/** One live proposal per source campaign; refreshed as data arrives. Sparse data is labeled, not hidden. */
export function proposeExperiment(repo: Repo, campaignId: string, report: CampaignReport): Experiment | null {
  const rows = report.byPlatform.filter((p) => p.engagementRate !== null && p.views !== null);
  if (!rows.length) return null;
  const campaign = repo.get("campaigns", campaignId);
  const content = repo.find("content_versions", { campaignId }, { orderBy: "version", desc: true, limit: 1 })[0];
  const hook = content?.hooks.find((h) => h.id === content.selectedHookId);
  const sample = rows.reduce((n, r) => n + (r.views ?? 0), 0);
  const uncertainty: Experiment["uncertainty"] = sample < 5000 ? "low_sample" : sample < 50000 ? "moderate" : "adequate";
  const sorted = [...rows].sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0));
  const best = sorted[0], worst = sorted[sorted.length - 1];
  const twoPlatforms = sorted.length > 1 && best.platform !== worst.platform;
  const confidence = Math.round(Math.min(0.85, (uncertainty === "adequate" ? 0.7 : uncertainty === "moderate" ? 0.55 : 0.35) + (twoPlatforms ? 0.05 : 0)) * 100) / 100;
  const data = {
    brandId: campaign.brandId,
    sourceCampaignId: campaign.id,
    hypothesis: twoPlatforms
      ? `The "${hook?.pattern ?? "selected"}" hook earned ${best.engagementRate}% engagement on ${best.platform} vs ${worst.engagementRate}% on ${worst.platform}. Test a platform-native opening for ${worst.platform} while keeping the hook for ${best.platform}.`
      : `The "${hook?.pattern ?? "selected"}" hook earned ${best.engagementRate}% engagement. Test it against the runner-up hook pattern next run.`,
    change: twoPlatforms ? `Write a ${worst.platform}-specific first 3 seconds; keep "${hook?.text ?? "current hook"}" on ${best.platform}` : `A/B the top two hook patterns`,
    comparisonPeriod: { from: campaign.createdAt, to: isoNow() },
    denominator: "views",
    sampleSize: sample,
    evidence: twoPlatforms
      ? [{ metric: "engagement_rate_pct", a: best.engagementRate ?? 0, b: worst.engagementRate ?? 0, note: `${best.platform} (A) vs ${worst.platform} (B), latest snapshots` }]
      : [{ metric: "engagement_rate_pct", a: best.engagementRate ?? 0, b: 0, note: "Single destination; no comparison arm yet" }],
    confidence,
    uncertainty,
  };
  const existing = repo.find("experiments", { sourceCampaignId: campaign.id, status: "proposed" })[0];
  if (existing) return repo.update("experiments", existing.id, data);
  const exp = repo.insert("experiments", { ...data, status: "proposed", appliedToCampaignId: null, decidedBy: null });
  repo.audit("experiment.proposed", "experiment", exp.id, { sampleSize: sample, uncertainty }, campaign.id, campaign.demo);
  return exp;
}

export function decideExperiment(deps: Deps, ctx: Ctx, id: string, decision: "accepted" | "rejected") {
  requirePerm(ctx, "experiment.decide");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const e = repo.get("experiments", id);
    if (e.status !== "proposed") throw new AppError("conflict", `Experiment is ${e.status}`);
    const updated = repo.update("experiments", e.id, { status: decision, decidedBy: ctx.userName });
    if (decision === "accepted") {
      const b = repo.get("brands", e.brandId);
      repo.update("brands", b.id, { pendingExperimentIds: [...new Set([...b.pendingExperimentIds, e.id])] });
    }
    repo.audit(`experiment.${decision}`, "experiment", e.id, {}, e.sourceCampaignId);
    return updated;
  });
}
