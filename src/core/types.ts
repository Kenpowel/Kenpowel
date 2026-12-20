// Domain entities. Every tenant-owned row carries workspaceId; timestamps are ISO UTC.

export type Role = "owner" | "operator" | "reviewer" | "community_manager" | "analyst";
export type OperatingMode = "manual" | "assisted" | "automated";
export type Platform = "instagram" | "youtube" | "facebook" | "tiktok" | "linkedin" | "x" | "pinterest" | "telegram" | "whatsapp";
export type Lang = "en" | "ar";

export const AGENTS = ["research", "content", "production", "distribution", "engagement", "analytics", "monetization"] as const;
export type AgentKey = (typeof AGENTS)[number];

export const CAMPAIGN_STATES = [
  "draft",
  "researching",
  "writing",
  "producing",
  "awaiting_approval",
  "scheduled",
  "publishing",
  "published",
  "partially_failed",
  "failed",
  "archived",
] as const;
export type CampaignState = (typeof CAMPAIGN_STATES)[number];

export interface Base {
  id: string;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
  traceId?: string;
}

export interface Workspace {
  id: string;
  workspaceId: string; // equals id, keeps tenant filtering uniform
  name: string;
  timezone: string;
  defaultMode: OperatingMode;
  financeApproverUserId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  workspaceId: string; // home workspace (for listing); access is via UserRole
  name: string;
  email: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserRole extends Base {
  userId: string;
  role: Role;
  brandIds: string[] | null; // null = all brands in workspace
}

export interface Brand extends Base {
  name: string;
  voice: string;
  audience: string;
  markets: string[];
  languages: Lang[];
  allowedClaims: string[];
  bannedPhrases: string[];
  approvedReplyTopics: string[];
  disclosures: string[];
  colors: { primary: string; secondary: string; ink: string };
  logoText: string;
  landingUrl: string;
  timezone: string;
  pendingExperimentIds: string[];
  spendCapMinor: number;
  currency: string;
}

export interface Capabilities {
  publish: boolean;
  mediaFormats: string[];
  commentRead: boolean;
  commentReply: boolean;
  dmReply: "none" | "inbound_window" | "opt_in_only";
  analytics: boolean;
  retentionMetrics: boolean;
  scheduling: "native" | "internal";
  authorization: string;
  quota: string;
  sandbox: boolean;
  status: "fixture" | "implemented_unverified" | "verified_live" | "provider_blocked" | "planned";
  notes: string;
}

export interface ConnectedAccount extends Base {
  brandId: string;
  platform: Platform;
  handle: string;
  externalId: string;
  mode: "fixture" | "dry_run" | "live";
  status: "connected" | "expired" | "disconnected";
  paused: boolean;
  tokenCiphertext: string | null; // encrypted server-side, never returned to clients
  tokenExpiresAt: string | null;
  scopes: string[];
  fixtureBehavior: "ok" | "fail" | "timeout_once" | "rate_limit_once" | "auth_expired";
  demo: boolean;
  /** Platform settings, e.g. Pinterest boardId, LinkedIn organization URN, X user id. */
  config?: Record<string, string>;
}

export interface Campaign extends Base {
  brandId: string;
  name: string;
  slug: string;
  objective: string;
  offer: string;
  audience: string;
  markets: string[];
  languages: Lang[];
  channels: string[]; // connected account ids
  postingFrequency: string;
  budgetMinor: number;
  currency: string;
  goals: { leads: number; meetings: number };
  mode: OperatingMode;
  timezone: string;
  state: CampaignState;
  paused: boolean;
  demo: boolean;
  currentStep: string | null;
  spendMinor: number;
  experimentIds: string[]; // accepted experiments applied to this run
  scheduleAt: string | null;
  pauseAtApproval?: boolean;
}

export interface ResearchSource extends Base {
  campaignId: string;
  briefId: string | null;
  url: string;
  title: string;
  publisher: string;
  publishedAt: string;
  retrievedAt: string;
  excerpt: string;
  kind: "trend" | "competitor" | "comment" | "hook" | "experiment";
  authorized: boolean;
}

export interface Brief extends Base {
  campaignId: string;
  version: number;
  schemaVersion: "brief.v1";
  market: string;
  targetAudience: string;
  summary: string;
  trends: { topic: string; score: number; evidenceSourceIds: string[] }[];
  outliers: { account: string; post: string; multiple: number; sourceId: string }[];
  commentThemes: { theme: string; share: number; sourceId: string }[];
  hookPatterns: { pattern: string; example: string }[];
  hypotheses: { statement: string; confidence: number }[];
  appliedExperimentIds: string[];
  confidence: number;
  model: string;
}

export interface ScriptScene {
  id: string;
  durationSec: number;
  onScreen: string;
  voiceover: string;
  visual: string;
}

export interface ChannelCopy {
  accountId: string;
  platform: Platform;
  caption: { en: string; ar?: string };
  title?: string;
  hashtags: string[];
  cta: string;
  link: string;
}

export interface Check {
  id: string;
  kind: "brand_voice" | "claim" | "disclosure" | "banned_phrase" | "rights" | "format";
  status: "pass" | "warn" | "fail";
  message: string;
  resolved: boolean;
}

export interface ContentVersion extends Base {
  campaignId: string;
  briefId: string;
  version: number;
  schemaVersion: "content.v1";
  hooks: { id: string; text: string; pattern: string; score: number }[];
  selectedHookId: string;
  script: ScriptScene[];
  channelCopy: ChannelCopy[];
  sources: string[];
  disclosures: string[];
  checks: Check[];
  editedBy: string | null;
  supersededBy: string | null;
  model: string;
}

export interface MediaAsset extends Base {
  campaignId: string;
  contentVersionId: string;
  version: number;
  kind: "video" | "thumbnail" | "subtitles_en" | "subtitles_ar" | "storyboard" | "voiceover";
  url: string;
  mime: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  bytes: number | null;
  renderer: string;
  provenance: { source: string; license: string; generatedBy: string }[];
  rights: { cleared: boolean; notes: string };
  validation: { ok: boolean; issues: string[] };
}

export interface Approval extends Base {
  campaignId: string;
  contentVersionId: string;
  mediaAssetIds: string[];
  accountIds: string[];
  fingerprint: string;
  status: "pending" | "approved" | "rejected" | "invalidated";
  decidedBy: string | null;
  decidedAt: string | null;
  note: string;
  automatic: boolean;
}

export interface Publication extends Base {
  campaignId: string;
  accountId: string;
  platform: Platform;
  contentVersionId: string;
  approvalId: string;
  status: "scheduled" | "publishing" | "unknown" | "published" | "failed" | "cancelled" | "blocked";
  scheduledAt: string;
  publishedAt: string | null;
  externalPostId: string | null;
  url: string | null;
  attempts: number;
  lastError: string | null;
  idempotencyKey: string;
  dryRun: boolean;
}

export interface Conversation extends Base {
  brandId: string;
  campaignId: string | null;
  publicationId: string | null;
  accountId: string;
  platform: Platform;
  kind: "comment" | "dm";
  threadKey: string;
  participantHandle: string;
  participantExternalId: string;
  intent: string | null;
  intentConfidence: number | null;
  status: "open" | "awaiting_reply_approval" | "replied" | "escalated" | "closed" | "suppressed";
  assignedTo: string | null;
  leadId: string | null;
  lastMessageAt: string;
  demo: boolean;
}

export interface Message extends Base {
  conversationId: string;
  direction: "inbound" | "outbound";
  provider: string;
  externalId: string;
  text: string;
  channel: "public_reply" | "private_reply" | "dm" | "comment";
  status: "received" | "draft" | "approved" | "sent" | "failed" | "rejected";
  draftedBy: string | null;
  approvedBy: string | null;
  sentAt: string | null;
}

export interface Lead extends Base {
  brandId: string;
  identityKey: string;
  name: string;
  handle: string;
  platform: Platform;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  consent: { marketing: boolean; source: string; at: string } | null;
  score: number;
  stage: "new" | "qualified" | "meeting_booked" | "won" | "lost" | "unqualified";
  sourceCampaignId: string | null;
  sourcePublicationId: string | null;
  touches: number;
  demo: boolean;
}

export interface Opportunity extends Base {
  leadId: string;
  campaignId: string | null;
  publicationId: string | null;
  name: string;
  valueMinor: number;
  currency: string;
  stage: "open" | "won" | "lost";
  paymentLinkUrl: string | null;
  paymentLinkStatus: "none" | "pending_finance_approval" | "created";
  collectedMinor: number;
}

export interface Meeting extends Base {
  leadId: string;
  opportunityId: string | null;
  campaignId: string | null;
  ownerUserId: string;
  slotStart: string;
  slotEnd: string;
  status: "confirmed" | "cancelled";
  slotKey: string;
  calendarEventId: string;
  idempotencyKey: string;
}

export interface AttributionTouch extends Base {
  leadId: string;
  campaignId: string | null;
  publicationId: string | null;
  kind: "comment" | "dm" | "link_click" | "booking";
  utm: Record<string, string>;
  rule: string;
  at: string;
}

export interface MetricSnapshot extends Base {
  campaignId: string;
  publicationId: string;
  platform: Platform;
  capturedAt: string;
  metrics: {
    impressions: number | null;
    reach: number | null;
    views: number | null;
    likes: number | null;
    comments: number | null;
    shares: number | null;
    saves: number | null;
    linkClicks: number | null;
    avgWatchPct: number | null;
  };
  missing: { metric: string; reason: string }[];
  source: "fixture" | "provider";
}

export interface Experiment extends Base {
  brandId: string;
  sourceCampaignId: string;
  hypothesis: string;
  change: string;
  comparisonPeriod: { from: string; to: string };
  denominator: string;
  sampleSize: number;
  evidence: { metric: string; a: number; b: number; note: string }[];
  confidence: number;
  uncertainty: "low_sample" | "moderate" | "adequate";
  status: "proposed" | "accepted" | "rejected" | "applied";
  appliedToCampaignId: string | null;
  decidedBy: string | null;
}

export interface AgentRun extends Base {
  campaignId: string;
  agent: AgentKey;
  stage: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "skipped";
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  retries: number;
  owner: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  spendMinor: number;
  error: string | null;
  jobId: string | null;
}

export type JobQueue = "pipeline" | "publish" | "engagement" | "analytics";
export interface Job extends Base {
  queue: JobQueue;
  type: string;
  payload: Record<string, unknown>;
  status: "queued" | "running" | "succeeded" | "failed" | "dead" | "cancelled";
  attempts: number;
  maxAttempts: number;
  runAfter: string;
  lockedUntil: string | null;
  idempotencyKey: string;
  lastError: string | null;
  campaignId: string | null;
  accountId: string | null;
  result: Record<string, unknown> | null;
}

export interface JobAttempt extends Base {
  jobId: string;
  attempt: number;
  status: "succeeded" | "failed" | "retry_scheduled" | "dead" | "deferred";
  startedAt: string;
  finishedAt: string;
  error: string | null;
  retryAfterMs: number | null;
}

export interface AuditEvent extends Base {
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  campaignId: string | null;
  data: Record<string, unknown>;
  demo: boolean;
}

export interface WebhookDelivery extends Base {
  provider: string;
  deliveryId: string;
  receivedAt: string;
  status: "accepted" | "duplicate" | "rejected";
  payloadHash: string;
}

export interface Suppression extends Base {
  identityKey: string;
  reason: "opt_out" | "complaint" | "manual";
  source: string;
}

export interface FixturePost extends Base {
  accountId: string;
  externalId: string;
  idempotencyKey: string;
  url: string;
}

export interface CalendarBusy extends Base {
  ownerUserId: string;
  start: string;
  end: string;
  label: string;
}

export interface PlanFields {
  name: string;
  tagline: string;
  priceMinor: number;
  currency: string;
  interval: "month" | "year";
  features: string[];
  highlighted: boolean;
  contactOnly: boolean;
  active: boolean;
  ctaLabel: string;
}

export interface Plan extends Base, PlanFields {
  key: string;
  sort: number;
  draft: PlanFields | null; // unpublished edits; the website only ever shows published fields
  publishedAt: string | null;
  stripe: { productId: string | null; priceId: string | null; paymentLinkId: string | null; paymentLinkUrl: string | null; mode: "fixture" | "test" | "live" | null; syncedAt: string | null; error: string | null };
}

export interface Subscription extends Base {
  planKey: string;
  planName: string;
  email: string | null;
  customerName: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  checkoutSessionId: string;
  status: "checkout_started" | "active" | "trialing" | "past_due" | "canceled" | "incomplete";
  amountMinor: number;
  currency: string;
  mode: "fixture" | "test" | "live";
  currentPeriodEnd: string | null;
  source: string;
}

export interface TableMap {
  plans: Plan;
  subscriptions: Subscription;
  workspaces: Workspace;
  users: User;
  user_roles: UserRole;
  brands: Brand;
  connected_accounts: ConnectedAccount;
  campaigns: Campaign;
  research_sources: ResearchSource;
  briefs: Brief;
  content_versions: ContentVersion;
  media_assets: MediaAsset;
  approvals: Approval;
  publications: Publication;
  conversations: Conversation;
  messages: Message;
  leads: Lead;
  opportunities: Opportunity;
  meetings: Meeting;
  attribution_touches: AttributionTouch;
  metric_snapshots: MetricSnapshot;
  experiments: Experiment;
  agent_runs: AgentRun;
  jobs: Job;
  job_attempts: JobAttempt;
  audit_events: AuditEvent;
  webhook_deliveries: WebhookDelivery;
  suppressions: Suppression;
  fixture_posts: FixturePost;
  calendar_busy: CalendarBusy;
}
export type TableName = keyof TableMap;
