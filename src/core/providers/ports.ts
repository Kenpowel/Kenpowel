// Integration ports. Fixture implementations live beside this file; live
// implementations (Anthropic, FFmpeg, Instagram, YouTube, local storage) live
// in src/server so they never ship to the browser demo.
import type {
  Plan, Brand, Campaign, Capabilities, ConnectedAccount, ContentVersion, Experiment, Lang, MetricSnapshot, Platform, Publication, ScriptScene,
} from "../types.js";

export interface SourceItem {
  url: string;
  title: string;
  publisher: string;
  publishedAt: string;
  excerpt: string;
  kind: "trend" | "competitor" | "comment" | "hook";
  metrics?: { views?: number; followerMedianViews?: number; comments?: number };
}

/** Authorized research inputs: official APIs, licensed feeds or operator uploads. */
export interface SourceFeed {
  readonly name: string;
  fetch(input: { topic: string; market: string; audience: string; since: string }): Promise<SourceItem[]>;
}

export interface BriefDraft {
  summary: string;
  market: string;
  targetAudience: string;
  trends: { topic: string; score: number; evidence: number[] }[];
  outliers: { account: string; post: string; multiple: number; evidence: number }[];
  commentThemes: { theme: string; share: number; evidence: number }[];
  hookPatterns: { pattern: string; example: string }[];
  hypotheses: { statement: string; confidence: number }[];
  confidence: number;
}

export interface ContentDraft {
  hooks: { text: string; pattern: string; score: number }[];
  selectedHook: number;
  script: Omit<ScriptScene, "id">[];
  captions: { platform: Platform; en: string; ar: string | null; title: string | null; hashtags: string[]; cta: string }[];
  claims: string[];
}

export interface IntentResult {
  intent: "demo_request" | "purchase_intent" | "question" | "praise" | "complaint" | "opt_out" | "spam" | "sensitive" | "general";
  confidence: number;
  reason: string;
}

export interface LlmUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMinor: number; // USD cents
}

export interface LanguageModel {
  readonly name: string;
  readonly live: boolean;
  brief(input: { brand: Brand; campaign: Campaign; sources: SourceItem[]; experiments: Experiment[] }): Promise<{ draft: BriefDraft; usage: LlmUsage }>;
  content(input: { brand: Brand; campaign: Campaign; brief: BriefDraft; platforms: Platform[]; feedback?: string }): Promise<{ draft: ContentDraft; usage: LlmUsage }>;
  classify(input: { brand: Brand; text: string; keyword: string }): Promise<{ result: IntentResult; usage: LlmUsage }>;
  reply(input: { brand: Brand; text: string; intent: string; link: string; lang: Lang; handle: string }): Promise<{ text: string; usage: LlmUsage }>;
}

export interface TextToSpeech {
  readonly name: string;
  synthesize(input: { text: string; lang: Lang; voice: string }): Promise<{ url: string | null; durationSec: number; license: string }>;
}

export interface RenderInput {
  campaignId: string;
  version: number;
  brand: Brand;
  scenes: ScriptScene[];
  hook: string;
  width: number;
  height: number;
  srtEn: string;
  srtAr: string | null;
}

export interface RenderOutput {
  video: { url: string; mime: string; bytes: number; durationSec: number; width: number; height: number } | null;
  thumbnail: { url: string; mime: string; bytes: number; width: number; height: number };
  storyboard: { url: string; mime: string };
  subtitles: { lang: Lang; url: string }[];
  renderer: string;
}

export interface Renderer {
  readonly name: string;
  render(input: RenderInput): Promise<RenderOutput>;
}

export interface ObjectStorage {
  readonly name: string;
  put(key: string, body: Uint8Array | string, mime: string): Promise<{ url: string; bytes: number }>;
}

export interface PublishRequest {
  account: ConnectedAccount;
  publication: Publication;
  content: ContentVersion;
  caption: string;
  title: string | null;
  link: string | null;
  videoUrl: string | null;
  thumbnailUrl: string | null;
  idempotencyKey: string;
}

export interface PublishResult {
  externalPostId: string;
  url: string;
  publishedAt: string;
}

export interface SocialAdapter {
  readonly platform: Platform | "fixture";
  capabilities(account: ConnectedAccount): Capabilities;
  publish(req: PublishRequest): Promise<PublishResult>;
  /** Look up whether a write with this idempotency key already landed (ambiguous-timeout reconciliation). */
  findByIdempotencyKey(account: ConnectedAccount, idempotencyKey: string, hint?: string | null): Promise<PublishResult | null>;
  reply(input: { account: ConnectedAccount; channel: "public_reply" | "private_reply" | "dm"; targetExternalId: string; text: string; idempotencyKey: string }): Promise<{ externalId: string }>;
  metrics(input: { account: ConnectedAccount; publication: Publication }): Promise<Pick<MetricSnapshot, "metrics" | "missing">>;
}

export interface CalendarPort {
  readonly name: string;
  busy(input: { workspaceId: string; ownerUserId: string; from: string; to: string }): Promise<{ start: string; end: string }[]>;
  createEvent(input: { ownerUserId: string; start: string; end: string; title: string; idempotencyKey: string }): Promise<{ eventId: string }>;
}

export interface PlanSyncResult {
  productId: string;
  priceId: string;
  paymentLinkId: string;
  paymentLinkUrl: string;
  mode: "fixture" | "test" | "live";
}

export interface BillingPort {
  readonly name: string;
  createPaymentLink(input: { amountMinor: number; currency: string; description: string; idempotencyKey: string }): Promise<{ url: string; id: string }>;
  /** fixture until a real provider answers; test/live from the provider account. */
  mode(): Promise<"fixture" | "test" | "live">;
  /** Create or update the product, price and payment link for a published plan. Prices are immutable at Stripe: a new amount makes a new price. */
  syncPlan(input: { plan: Plan; workspaceId: string; successUrl: string }): Promise<PlanSyncResult>;
  createCheckout(input: { plan: Plan; email: string | null; successUrl: string; cancelUrl: string; metadata: Record<string, string>; idempotencyKey: string }): Promise<{ id: string; url: string; mode: "fixture" | "test" | "live" }>;
}

export interface CrmPort {
  readonly name: string;
  /** Mirror a lead/opportunity into an external CRM; the local tables remain the source of truth for attribution. */
  upsertLead(input: { identityKey: string; name: string; score: number; source: string }): Promise<{ externalId: string }>;
}

export interface Ports {
  llm: LanguageModel;
  tts: TextToSpeech;
  renderer: Renderer;
  storage: ObjectStorage;
  sourceFeed: SourceFeed;
  social: (account: ConnectedAccount) => SocialAdapter;
  calendar: CalendarPort;
  billing: BillingPort;
  crm: CrmPort;
  webhookSecret: (provider: string) => string;
  clock: { now(): number };
}
