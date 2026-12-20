// Deterministic fixture providers. Used by the guided demo, the test suite and
// any adapter that has no credentials yet. Everything they produce is labeled.
import { AmbiguousTimeoutError, CredentialsExpiredError, ProviderError, RateLimitError } from "../errors.js";
import type { Store } from "../store.js";
import type { Brand, Capabilities, ConnectedAccount, Platform } from "../types.js";
import { campaignKeyword, isoNow, seededRandom, sha256Hex, uid } from "../util.js";
import { capabilityFor } from "./capabilities.js";
import type {
  BillingPort, BriefDraft, CalendarPort, ContentDraft, CrmPort, IntentResult, LanguageModel, LlmUsage, ObjectStorage, RenderInput,
  RenderOutput, Renderer, SocialAdapter, SourceFeed, SourceItem, TextToSpeech,
} from "./ports.js";

const FIXTURE_USAGE = (n: number): LlmUsage => ({ model: "fixture-llm", inputTokens: n * 40, outputTokens: n * 25, costMinor: 0 });

// ---------------------------------------------------------------------------
export class FixtureSourceFeed implements SourceFeed {
  readonly name = "fixture-trend-feed";
  async fetch(input: { topic: string; market: string; audience: string; since: string }): Promise<SourceItem[]> {
    const t = input.topic.toLowerCase();
    const d = (daysAgo: number) => new Date(Date.parse(input.since) + (14 - daysAgo) * 86400000).toISOString();
    const base = "https://feeds.example-intelsity.test";
    return [
      { kind: "trend", url: `${base}/trends/uae/b2b-delivery-speed`, title: `Searches for "same day ${t}" up 41% in ${input.market}`, publisher: "Fixture Trend Feed", publishedAt: d(2), excerpt: `Week-over-week interest in same-day ${t} rose 41% across ${input.market}, led by SME owners searching in English and Arabic.`, metrics: { views: 182000 } },
      { kind: "trend", url: `${base}/trends/uae/live-tracking`, title: "Live tracking is the top requested feature", publisher: "Fixture Trend Feed", publishedAt: d(5), excerpt: "62% of surveyed operations managers rank live shipment tracking above price when switching providers.", metrics: { views: 96000 } },
      { kind: "competitor", url: `${base}/outliers/competitor-a/reel-8841`, title: "Competitor reel: '3 dispatch mistakes' hit 9.4x median views", publisher: "Authorized competitor feed", publishedAt: d(4), excerpt: "A 21-second reel listing three dispatch mistakes reached 9.4x the account's median views; comments asked for a checklist.", metrics: { views: 412000, followerMedianViews: 43800, comments: 1260 } },
      { kind: "competitor", url: `${base}/outliers/competitor-b/short-1203`, title: "Competitor short: before/after route map at 5.1x median", publisher: "Authorized competitor feed", publishedAt: d(7), excerpt: "A before/after route map with a cost counter outperformed the account median 5.1x.", metrics: { views: 160000, followerMedianViews: 31000, comments: 380 } },
      { kind: "comment", url: `${base}/comments/own-account/themes-week-47`, title: "Comment themes on our last 30 posts", publisher: "Brand inbox export (operator upload)", publishedAt: d(1), excerpt: "Top themes: price transparency (34%), delivery windows for Friday (22%), Arabic-language support (18%), integration with Shopify (11%).", metrics: { comments: 640 } },
      { kind: "hook", url: `${base}/hooks/library/numbered-mistakes`, title: "Hook pattern: numbered mistakes + cost", publisher: "Intelsity hook library", publishedAt: d(10), excerpt: "Hooks that pair a number with a money loss retain 18% more viewers past 3 seconds in B2B verticals." },
    ];
  }
}

// ---------------------------------------------------------------------------
const AR = {
  hook1: "ثلاثة أخطاء في الشحن تكلّف شركتك آلاف الدراهم كل شهر",
  hook2: "هل ما زلت تنتظر شحنتك حتى الغد؟",
  hook3: "شاهد كيف نختصر زمن التسليم في نفس اليوم",
  caption: (brand: string, kw: string) => `${brand}: توصيل في نفس اليوم مع تتبّع مباشر لكل شحنة في الإمارات. علّق بكلمة ${kw} وسنرسل لك عرضاً توضيحياً مجانياً.`,
  replyDemo: (link: string) => `شكراً لاهتمامك! هذا رابط حجز العرض التوضيحي: ${link}`,
  replyGeneral: "شكراً لتواصلك معنا! سيرد عليك أحد أعضاء فريقنا قريباً.",
};

function keywordFor(campaign: { objective: string }): string {
  return campaignKeyword(campaign.objective);
}

export class FixtureLLM implements LanguageModel {
  readonly name = "fixture-llm";
  readonly live = false;

  async brief({ brand, campaign, sources, experiments }: Parameters<LanguageModel["brief"]>[0]): Promise<{ draft: BriefDraft; usage: LlmUsage }> {
    const idx = (k: string) => sources.findIndex((s) => s.kind === k);
    const trends = sources.map((s, i) => ({ s, i })).filter((x) => x.s.kind === "trend");
    const comps = sources.map((s, i) => ({ s, i })).filter((x) => x.s.kind === "competitor");
    const draft: BriefDraft = {
      summary: `${campaign.audience} in ${campaign.markets.join(" and ")} are searching for faster, trackable delivery. Competitor outliers use numbered-mistake hooks with a money cost. Lead with the cost of slow dispatch, prove it with live tracking, and close on "${campaign.offer}".`,
      market: campaign.markets.join(", "),
      targetAudience: campaign.audience,
      trends: trends.map((x, n) => ({ topic: x.s.title, score: Math.round((0.86 - n * 0.12) * 100) / 100, evidence: [x.i] })),
      outliers: comps.map((x) => ({
        account: x.s.publisher === "Authorized competitor feed" ? x.s.url.split("/")[4] : x.s.publisher,
        post: x.s.title,
        multiple: Math.round(((x.s.metrics?.views ?? 1) / (x.s.metrics?.followerMedianViews ?? 1)) * 10) / 10,
        evidence: x.i,
      })),
      commentThemes: [
        { theme: "Price transparency", share: 0.34, evidence: Math.max(0, idx("comment")) },
        { theme: "Friday delivery windows", share: 0.22, evidence: Math.max(0, idx("comment")) },
        { theme: "Arabic-language support", share: 0.18, evidence: Math.max(0, idx("comment")) },
      ],
      hookPatterns: [
        { pattern: "Numbered mistakes + cost", example: "3 shipping mistakes costing you AED 1,000s a month" },
        { pattern: "Before / after", example: "Same route, two outcomes: 26 hours vs 5 hours" },
        { pattern: "Direct question", example: "Still waiting until tomorrow for your shipment?" },
      ],
      hypotheses: [
        { statement: "A numbered-mistakes hook will beat a question hook on 3-second hold for SME owners.", confidence: 0.64 },
        { statement: `A keyword CTA ("comment ${keywordFor(campaign)}") will produce more qualified conversations than a link-in-bio CTA.`, confidence: 0.58 },
        ...experiments.map((e) => ({ statement: `Carry-over experiment: ${e.change}`, confidence: Math.min(0.9, e.confidence) })),
      ],
      confidence: sources.length >= 5 ? 0.71 : 0.45,
    };
    void brand;
    return { draft, usage: FIXTURE_USAGE(sources.length + 4) };
  }

  async content({ brand, campaign, brief, platforms, feedback }: Parameters<LanguageModel["content"]>[0]): Promise<{ draft: ContentDraft; usage: LlmUsage }> {
    const kw = keywordFor(campaign);
    const rnd = seededRandom(campaign.id + (feedback ?? ""));
    const hooks = [
      { text: "3 shipping mistakes costing your business thousands every month", pattern: "Numbered mistakes + cost", score: 0.82 },
      { text: "Still waiting until tomorrow for your shipment?", pattern: "Direct question", score: 0.67 },
      { text: "Same route. 26 hours vs 5 hours. Here's the difference.", pattern: "Before / after", score: 0.74 },
    ].map((h) => ({ ...h, score: Math.round((h.score + (rnd() - 0.5) * 0.06) * 100) / 100 }));
    if (feedback) hooks.unshift({ text: `Revised: ${feedback.slice(0, 70)}`, pattern: "Operator direction", score: 0.7 });
    const best = hooks.reduce((bi, h, i) => (h.score > hooks[bi].score ? i : bi), 0);
    const claims = brand.allowedClaims.slice(0, 2);
    const script = [
      { durationSec: 3, onScreen: hooks[best].text, voiceover: hooks[best].text, visual: "Bold type over a dispatch board" },
      { durationSec: 4, onScreen: "Mistake 1: batching orders until the afternoon", voiceover: "One: batching orders until the afternoon pushes delivery to tomorrow.", visual: "Clock jumps from 10:00 to 16:00" },
      { durationSec: 4, onScreen: "Mistake 2: no live tracking", voiceover: "Two: no live tracking, so your team answers 'where is it' calls all day.", visual: "Phone ringing icon, call counter" },
      { durationSec: 4, onScreen: "Mistake 3: one courier for every route", voiceover: "Three: one courier for every route, even when a closer driver is free.", visual: "Map with two driver pins" },
      { durationSec: 4, onScreen: claims[0] ?? brand.name, voiceover: `${brand.name} fixes all three. ${claims[0] ?? ""}`.trim(), visual: "Brand card with route map" },
      { durationSec: 3, onScreen: `Comment ${kw} for a free walkthrough`, voiceover: `Comment ${kw} and we'll send you a walkthrough.`, visual: "CTA card" },
    ];
    const tags: Record<string, string[]> = {
      instagram: ["#dubaibusiness", "#logistics", "#uaesme", "#samedaydelivery"],
      youtube: ["#Shorts", "#logistics", "#dubai"],
      tiktok: ["#smallbusiness", "#dubai", "#logistics", "#fyp"],
      x: ["#Logistics", "#Dubai"],
      linkedin: ["#Logistics", "#SupplyChain", "#UAEBusiness"],
      pinterest: ["#smallbusinesstips", "#shipping", "#dubai"],
    };
    const en: Record<string, string> = {
      linkedin: `Most SMEs in the UAE lose a day on every order through three avoidable dispatch mistakes: batching orders, running without live tracking, and using one courier for every route. ${brand.name} fixes all three. Comment ${kw} and we'll send you a 15-minute walkthrough.`,
      x: `${hooks[best].text}. Same-day dispatch + live tracking from ${brand.name}. Reply ${kw} for a free walkthrough.`,
      pinterest: `${hooks[best].text}. A practical checklist for UAE small businesses: same-day dispatch, live tracking and smarter courier routing.`,
      tiktok: `${hooks[best].text} 📦 Comment ${kw} and we'll show you how.`,
    };
    const ctaFor = (p: string) => (p === "x" ? `Reply ${kw}` : p === "pinterest" ? "Visit the walkthrough" : `Comment ${kw}`);
    const captions = platforms.map((p) => ({
      platform: p,
      en: en[p] ?? `${hooks[best].text}. ${brand.name} gives you same-day dispatch and live tracking on every shipment. Comment ${kw} and we'll send you a free walkthrough.`,
      ar: campaign.languages.includes("ar") ? AR.caption(brand.name, kw) : null,
      title: p === "youtube" ? `${hooks[best].text} #Shorts`.slice(0, 95) : p === "pinterest" ? "3 shipping mistakes small businesses make" : null,
      hashtags: tags[p] ?? ["#business"],
      cta: ctaFor(p),
    }));
    return { draft: { hooks, selectedHook: best, script, captions, claims }, usage: FIXTURE_USAGE(12) };
  }

  async classify({ text, keyword }: Parameters<LanguageModel["classify"]>[0]): Promise<{ result: IntentResult; usage: LlmUsage }> {
    const t = text.toLowerCase();
    const r = (intent: IntentResult["intent"], confidence: number, reason: string): IntentResult => ({ intent, confidence, reason });
    let result: IntentResult;
    if (/\b(stop|unsubscribe|opt[ -]?out)\b|إلغاء الاشتراك|توقف/.test(t)) result = r("opt_out", 0.97, "Explicit opt-out wording");
    else if (/\b(lawsuit|lawyer|suicide|medical|injury|harass)/.test(t)) result = r("sensitive", 0.9, "Sensitive topic; route to a human");
    else if (/\b(scam|terrible|refund|worst|complaint|broken|never arrived|fraud)\b/.test(t)) result = r("complaint", 0.88, "Negative experience language");
    else if (new RegExp(`\\b${keyword.toLowerCase()}\\b`).test(t)) result = r("demo_request", 0.95, `Contains campaign keyword ${keyword}`);
    else if (/\b(price|pricing|cost|how much|quote|rates?)\b|كم السعر|بكم/.test(t)) result = r("purchase_intent", 0.82, "Asks about price");
    else if (/https?:\/\/|follow for follow|crypto|giveaway/.test(t)) result = r("spam", 0.8, "Link or spam pattern");
    else if (/\?|؟/.test(t)) result = r("question", 0.6, "Question without buying signal");
    else if (/(love|great|amazing|🔥|👏|nice)/.test(t)) result = r("praise", 0.7, "Positive sentiment");
    else result = r("general", 0.4, "No clear intent");
    return { result, usage: FIXTURE_USAGE(1) };
  }

  async reply({ brand, intent, link, lang, handle }: Parameters<LanguageModel["reply"]>[0]): Promise<{ text: string; usage: LlmUsage }> {
    let text: string;
    if (lang === "ar") text = intent === "demo_request" || intent === "purchase_intent" ? AR.replyDemo(link) : AR.replyGeneral;
    else if (intent === "demo_request") text = `Thanks @${handle}! Here's your walkthrough and booking link: ${link}`;
    else if (intent === "purchase_intent") text = `Great question @${handle}. Pricing depends on volume; book 15 minutes and we'll quote you: ${link}`;
    else if (intent === "praise") text = `Thank you @${handle}! 🙌`;
    else if (intent === "question") text = `Good question @${handle}. The ${brand.name} team will follow up here shortly.`;
    else text = `Thanks for reaching out @${handle}. A member of the ${brand.name} team will follow up.`;
    return { text, usage: FIXTURE_USAGE(1) };
  }
}

// ---------------------------------------------------------------------------
export class FixtureTTS implements TextToSpeech {
  readonly name = "fixture-tts (silent)";
  async synthesize(input: { text: string }): Promise<{ url: string | null; durationSec: number; license: string }> {
    return { url: null, durationSec: Math.max(2, Math.round(input.text.split(/\s+/).length / 2.6)), license: "No audio generated in fixture mode" };
  }
}

// ---------------------------------------------------------------------------
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)] + (b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]) + (c === undefined ? "=" : B64[c & 63]);
  }
  return out;
}

/** Stores objects as data: URIs. Used by the browser demo and tests. */
export class InlineStorage implements ObjectStorage {
  readonly name = "inline-data-uri";
  async put(_key: string, body: Uint8Array | string, mime: string) {
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
    return { url: `data:${mime};base64,${base64(bytes)}`, bytes: bytes.length };
  }
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function wrap(text: string, max: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max) {
      if (cur) lines.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

export function thumbnailSvg(brand: Brand, hook: string, w = 1080, h = 1920): string {
  const lines = wrap(hook, 18).slice(0, 5);
  const c = brand.colors;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 1080 1920">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.primary}"/><stop offset="1" stop-color="${c.secondary}"/></linearGradient>
<radialGradient id="r" cx="0.8" cy="0.15" r="0.7"><stop offset="0" stop-color="#ffffff" stop-opacity="0.35"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>
<rect width="1080" height="1920" fill="url(#g)"/><rect width="1080" height="1920" fill="url(#r)"/>
<g font-family="Inter, 'DejaVu Sans', sans-serif" fill="${c.ink}">
<text x="80" y="200" font-size="44" font-weight="600" letter-spacing="6" opacity="0.85">${esc(brand.logoText.toUpperCase())}</text>
${lines.map((l, i) => `<text x="80" y="${760 + i * 118}" font-size="100" font-weight="800">${esc(l)}</text>`).join("\n")}
<rect x="80" y="1640" rx="44" width="560" height="96" fill="${c.ink}" opacity="0.92"/>
<text x="124" y="1704" font-size="44" font-weight="700" fill="${c.primary}">Watch the breakdown</text>
</g></svg>`;
}

export function storyboardSvg(brand: Brand, scenes: { onScreen: string; durationSec: number; visual: string }[]): string {
  const cw = 270, ch = 480, gap = 24;
  const W = scenes.length * (cw + gap) + gap;
  const c = brand.colors;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${ch + 120}" viewBox="0 0 ${W} ${ch + 120}">
<rect width="100%" height="100%" fill="#0f1220"/>
<g font-family="Inter, 'DejaVu Sans', sans-serif">
${scenes
  .map((s, i) => {
    const x = gap + i * (cw + gap);
    const lines = wrap(s.onScreen, 14).slice(0, 5);
    return `<g transform="translate(${x},24)"><rect width="${cw}" height="${ch}" rx="18" fill="${i % 2 ? c.secondary : c.primary}"/>
${lines.map((l, j) => `<text x="18" y="${180 + j * 34}" font-size="26" font-weight="700" fill="${c.ink}">${esc(l)}</text>`).join("")}
<text x="18" y="40" font-size="18" fill="${c.ink}" opacity="0.8">Scene ${i + 1} · ${s.durationSec}s</text>
<text x="0" y="${ch + 40}" font-size="16" fill="#c8cbe0">${esc(s.visual.slice(0, 34))}</text></g>`;
  })
  .join("\n")}
</g></svg>`;
}

/** Browser-safe renderer: storyboard + thumbnail SVGs and subtitle files, no video. */
export class SvgPreviewRenderer implements Renderer {
  readonly name = "svg-preview (no video)";
  constructor(private storage: ObjectStorage) {}
  async render(input: RenderInput): Promise<RenderOutput> {
    const key = `media/${input.campaignId}/v${input.version}`;
    const thumb = await this.storage.put(`${key}/thumbnail.svg`, thumbnailSvg(input.brand, input.hook), "image/svg+xml");
    const sb = await this.storage.put(`${key}/storyboard.svg`, storyboardSvg(input.brand, input.scenes), "image/svg+xml");
    const subs: { lang: "en" | "ar"; url: string }[] = [{ lang: "en", url: (await this.storage.put(`${key}/captions.en.srt`, input.srtEn, "application/x-subrip")).url }];
    if (input.srtAr) subs.push({ lang: "ar" as const, url: (await this.storage.put(`${key}/captions.ar.srt`, input.srtAr, "application/x-subrip")).url });
    return { video: null, thumbnail: { ...thumb, mime: "image/svg+xml", width: input.width, height: input.height }, storyboard: { url: sb.url, mime: "image/svg+xml" }, subtitles: subs, renderer: this.name };
  }
}

// ---------------------------------------------------------------------------
/**
 * Fixture social adapter. Simulates a provider, including provider-side
 * idempotency, and lets operators inject failures per account.
 */
export class FixtureSocialAdapter implements SocialAdapter {
  readonly platform = "fixture" as const;
  constructor(private store: Store) {}

  capabilities(account: ConnectedAccount): Capabilities {
    return { ...capabilityFor(account.platform), status: "fixture", sandbox: true, notes: "Fixture adapter: simulated provider, no network calls." };
  }

  private existing(account: ConnectedAccount, key: string) {
    return this.store.find("fixture_posts", { accountId: account.id, idempotencyKey: key })[0] ?? null;
  }

  private setBehavior(account: ConnectedAccount, b: ConnectedAccount["fixtureBehavior"]) {
    this.store.update("connected_accounts", account.id, { fixtureBehavior: b });
  }

  private land(account: ConnectedAccount, key: string) {
    const ext = `fx_${account.platform}_${sha256Hex(key).slice(0, 12)}`;
    const paths: Record<string, string> = { youtube: "youtube.example.test/shorts", instagram: "instagram.example.test/reel", tiktok: "tiktok.example.test/video", x: "x.example.test/status", linkedin: "linkedin.example.test/feed/update", pinterest: "pinterest.example.test/pin" };
    const url = `https://${paths[account.platform] ?? `${account.platform}.example.test/post`}/${ext}`;
    const now = isoNow();
    this.store.insert("fixture_posts", { id: uid("fxp"), workspaceId: account.workspaceId, createdAt: now, updatedAt: now, accountId: account.id, externalId: ext, idempotencyKey: key, url });
    return { externalPostId: ext, url, publishedAt: now };
  }

  async publish(req: Parameters<SocialAdapter["publish"]>[0]) {
    const acc = this.store.get("connected_accounts", req.account.id)!;
    const prior = this.existing(acc, req.idempotencyKey);
    if (prior) return { externalPostId: prior.externalId, url: prior.url, publishedAt: prior.createdAt };
    switch (acc.fixtureBehavior) {
      case "fail":
        throw new ProviderError("Fixture provider rejected the media (simulated permanent failure)", false);
      case "auth_expired":
        throw new CredentialsExpiredError();
      case "rate_limit_once":
        this.setBehavior(acc, "ok");
        throw new RateLimitError(1200, "Fixture provider returned 429 (simulated)");
      case "timeout_once":
        this.setBehavior(acc, "ok");
        this.land(acc, req.idempotencyKey); // the write lands, but we never hear back
        throw new AmbiguousTimeoutError("Fixture provider timed out after accepting the upload (simulated)");
      default:
        return this.land(acc, req.idempotencyKey);
    }
  }

  async findByIdempotencyKey(account: ConnectedAccount, key: string) {
    const p = this.existing(account, key);
    return p ? { externalPostId: p.externalId, url: p.url, publishedAt: p.createdAt } : null;
  }

  async reply(input: Parameters<SocialAdapter["reply"]>[0]) {
    if (input.account.fixtureBehavior === "auth_expired") throw new CredentialsExpiredError();
    return { externalId: `fx_reply_${sha256Hex(input.idempotencyKey).slice(0, 12)}` };
  }

  async metrics({ account, publication }: Parameters<SocialAdapter["metrics"]>[0]) {
    const r = seededRandom(publication.id);
    const impressions = Math.round(8000 + r() * 30000);
    const reach = Math.round(impressions * (0.6 + r() * 0.2));
    const views = Math.round(impressions * (0.8 + r() * 0.15));
    const gaps = FIXTURE_GAPS[account.platform] ?? {};
    const missing = Object.entries(gaps).map(([metric, reason]) => ({ metric, reason }));
    const v = (metric: string, n: number) => (metric in gaps ? null : n);
    return {
      metrics: {
        impressions: v("impressions", impressions),
        reach: v("reach", reach),
        views,
        likes: v("likes", Math.round(views * (0.04 + r() * 0.03))),
        comments: v("comments", Math.round(views * (0.004 + r() * 0.004))),
        shares: v("shares", Math.round(views * (0.003 + r() * 0.004))),
        saves: v("saves", Math.round(views * (0.006 + r() * 0.006))),
        linkClicks: v("linkClicks", Math.round(reach * (0.008 + r() * 0.006))),
        avgWatchPct: v("avgWatchPct", Math.round((38 + r() * 30) * 10) / 10),
      },
      missing,
    };
  }
}

/** Metrics each platform does not report (fixtures mirror the live APIs so reports flag the same gaps). */
const FIXTURE_GAPS: Record<string, Record<string, string>> = {
  instagram: { avgWatchPct: "Instagram exposes average watch time, not watch percentage", linkClicks: "Reels have no link clicks; measured through UTM landing-page analytics" },
  youtube: { linkClicks: "YouTube Shorts do not report link clicks; use UTM landing-page analytics", saves: "YouTube does not report saves", impressions: "Not available from the Analytics API" },
  tiktok: { saves: "Not returned by video.list", linkClicks: "No link clicks on TikTok videos", avgWatchPct: "Retention is not exposed to Content Posting API apps", impressions: "Not returned by video.list", reach: "Not returned by video.list" },
  x: { saves: "Bookmarks are not exposed for this access level", avgWatchPct: "Video retention is not exposed in public metrics", reach: "X reports impressions, not unique reach" },
  linkedin: { saves: "LinkedIn does not report saves", avgWatchPct: "Video retention is not exposed for organization posts", reach: "Organization post stats report impressions, not unique reach" },
  pinterest: { comments: "Not reported for Pins", shares: "Not reported for Pins", likes: "Pinterest reports saves instead of likes", reach: "Pin analytics report impressions, not unique reach" },
};

// ---------------------------------------------------------------------------
export class FixtureCalendar implements CalendarPort {
  readonly name = "fixture-calendar";
  constructor(private store: Store) {}
  async busy(input: { workspaceId: string; ownerUserId: string; from: string; to: string }) {
    return this.store
      .find("calendar_busy", { workspaceId: input.workspaceId, ownerUserId: input.ownerUserId })
      .filter((b) => b.end > input.from && b.start < input.to)
      .map((b) => ({ start: b.start, end: b.end }));
  }
  async createEvent(input: { idempotencyKey: string }) {
    return { eventId: `fx_evt_${sha256Hex(input.idempotencyKey).slice(0, 10)}` };
  }
}

export class FixtureBilling implements BillingPort {
  readonly name = "fixture-billing (simulated Stripe)";
  async mode() {
    return "fixture" as const;
  }
  async createPaymentLink(input: { amountMinor: number; currency: string; idempotencyKey: string }) {
    const id = `fx_pl_${sha256Hex(input.idempotencyKey).slice(0, 10)}`;
    return { id, url: `https://pay.example-intelsity.test/${id}?amount=${input.amountMinor}&currency=${input.currency}` };
  }
  async syncPlan(input: Parameters<BillingPort["syncPlan"]>[0]) {
    const h = sha256Hex(`${input.plan.key}:${input.plan.priceMinor}:${input.plan.currency}:${input.plan.interval}`).slice(0, 10);
    return { productId: `fx_prod_${input.plan.key}`, priceId: `fx_price_${h}`, paymentLinkId: `fx_plink_${h}`, paymentLinkUrl: `#checkout-sim/plink_${input.plan.key}`, mode: "fixture" as const };
  }
  async createCheckout(input: Parameters<BillingPort["createCheckout"]>[0]) {
    const id = `cs_fixture_${sha256Hex(input.idempotencyKey).slice(0, 16)}`;
    return { id, url: `#checkout-sim/${id}`, mode: "fixture" as const };
  }
}

export class FixtureCrm implements CrmPort {
  readonly name = "intelsity-local-crm";
  async upsertLead(input: { identityKey: string }) {
    return { externalId: `crm_${sha256Hex(input.identityKey).slice(0, 10)}` };
  }
}

export function platformLabel(p: Platform): string {
  return ({ instagram: "Instagram", youtube: "YouTube", facebook: "Facebook", tiktok: "TikTok", linkedin: "LinkedIn", x: "X", pinterest: "Pinterest", telegram: "Telegram", whatsapp: "WhatsApp" } as const)[p];
}
