// Versioned schemas. Model outputs are validated here before any downstream
// agent sees them; API request bodies are validated before services run.
import { z } from "zod/v4";
import { AppError } from "./errors.js";

const platform = z.enum(["instagram", "youtube", "facebook", "tiktok", "linkedin", "x", "pinterest", "telegram", "whatsapp"]);
const unit = z.number().min(0).max(1);

export const BriefDraftV1 = z.object({
  summary: z.string().min(20).max(2000),
  market: z.string().min(2).max(200),
  targetAudience: z.string().min(2).max(400),
  trends: z.array(z.object({ topic: z.string().max(300), score: unit, evidence: z.array(z.number().int().min(0)).min(1) })).min(1).max(10),
  outliers: z.array(z.object({ account: z.string().max(120), post: z.string().max(300), multiple: z.number().min(0).max(1000), evidence: z.number().int().min(0) })).max(10),
  commentThemes: z.array(z.object({ theme: z.string().max(200), share: unit, evidence: z.number().int().min(0) })).max(10),
  hookPatterns: z.array(z.object({ pattern: z.string().max(120), example: z.string().max(300) })).min(1).max(10),
  hypotheses: z.array(z.object({ statement: z.string().max(400), confidence: unit })).min(1).max(8),
  confidence: unit,
});

export const ContentDraftV1 = z.object({
  hooks: z.array(z.object({ text: z.string().min(5).max(160), pattern: z.string().max(80), score: unit })).min(2).max(6),
  selectedHook: z.number().int().min(0),
  script: z.array(z.object({ durationSec: z.number().min(1).max(15), onScreen: z.string().min(1).max(120), voiceover: z.string().max(400), visual: z.string().max(200) })).min(3).max(10),
  captions: z.array(z.object({ platform, en: z.string().min(10).max(2200), ar: z.string().max(2200).nullable(), title: z.string().max(100).nullable(), hashtags: z.array(z.string().max(60)).max(30), cta: z.string().max(80) })).min(1),
  claims: z.array(z.string().max(300)).max(10),
});

export const IntentV1 = z.object({
  intent: z.enum(["demo_request", "purchase_intent", "question", "praise", "complaint", "opt_out", "spam", "sensitive", "general"]),
  confidence: unit,
  reason: z.string().max(300),
});

export const ReplyV1 = z.object({ text: z.string().min(1).max(900) });

export const SCHEMA_VERSIONS = { brief: "brief.v1", content: "content.v1", intent: "intent.v1", reply: "reply.v1" } as const;

export function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new AppError("validation_failed", `${what} failed validation`, {
      issues: r.error.issues.slice(0, 12).map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return r.data;
}

// ---------------------------------------------------------------- API inputs
const lang = z.enum(["en", "ar"]);
const mode = z.enum(["manual", "assisted", "automated"]);

export const CreateCampaignInput = z.object({
  brandId: z.string().min(1),
  name: z.string().min(3).max(120),
  objective: z.string().min(3).max(500),
  offer: z.string().min(3).max(300),
  audience: z.string().min(3).max(400),
  markets: z.array(z.string().min(2).max(60)).min(1).max(10),
  languages: z.array(lang).min(1).max(2),
  channels: z.array(z.string()).min(1).max(10),
  postingFrequency: z.string().max(80).default("3 per week"),
  budgetMinor: z.number().int().min(0).max(1_000_000_000).default(0),
  currency: z.string().length(3).default("AED"),
  goals: z.object({ leads: z.number().int().min(0), meetings: z.number().int().min(0) }).default({ leads: 20, meetings: 5 }),
  mode: mode.optional(),
  scheduleAt: z.string().datetime().nullable().optional(),
  autoStart: z.boolean().default(false),
});

export const EditContentInput = z.object({
  selectedHookId: z.string().optional(),
  hooks: z.array(z.object({ id: z.string(), text: z.string().min(5).max(160) })).optional(),
  script: z.array(z.object({ id: z.string(), onScreen: z.string().min(1).max(120), voiceover: z.string().max(400), durationSec: z.number().min(1).max(15), visual: z.string().max(200) })).optional(),
  captions: z.array(z.object({ accountId: z.string(), en: z.string().min(1).max(2200), ar: z.string().max(2200).optional() })).optional(),
  resolveCheckIds: z.array(z.string()).optional(),
});

export const DecideApprovalInput = z.object({ decision: z.enum(["approved", "rejected"]), note: z.string().max(1000).default("") });
export const RerunStageInput = z.object({ feedback: z.string().max(500).optional() });
export const ScheduleInput = z.object({ scheduleAt: z.string().datetime().nullable().optional() });
export const ReplyDecisionInput = z.object({ decision: z.enum(["approve", "reject"]), text: z.string().min(1).max(900).optional() });
export const BookInput = z.object({ slotStart: z.string().datetime(), durationMin: z.number().int().min(15).max(120).default(30) });
export const AccountUpdateInput = z.object({
  paused: z.boolean().optional(),
  mode: z.enum(["fixture", "dry_run", "live"]).optional(),
  fixtureBehavior: z.enum(["ok", "fail", "timeout_once", "rate_limit_once", "auth_expired"]).optional(),
  reconnect: z.boolean().optional(),
  config: z.record(z.string().max(40), z.string().max(200)).optional(),
});
export const WorkspaceUpdateInput = z.object({ defaultMode: mode.optional(), financeApproverUserId: z.string().nullable().optional(), timezone: z.string().min(3).max(60).optional() });
export const BrandUpdateInput = z.object({
  voice: z.string().min(5).max(600).optional(),
  allowedClaims: z.array(z.string().min(3).max(300)).max(30).optional(),
  bannedPhrases: z.array(z.string().min(1).max(80)).max(50).optional(),
  approvedReplyTopics: z.array(z.enum(["demo_request", "purchase_intent", "question", "praise", "general"])).max(10).optional(),
  disclosures: z.array(z.string().min(3).max(200)).max(5).optional(),
  landingUrl: z.string().url().optional(),
  spendCapMinor: z.number().int().min(0).max(100_000_000).optional(),
});
export const CampaignUpdateInput = z.object({ paused: z.boolean().optional(), archived: z.boolean().optional(), mode: mode.optional(), pauseAtApproval: z.boolean().optional() });
export const ExperimentDecisionInput = z.object({ decision: z.enum(["accepted", "rejected"]) });
export const LeadUpdateInput = z.object({ email: z.string().email().optional(), emailVerified: z.boolean().optional(), consentMarketing: z.boolean().optional(), stage: z.enum(["new", "qualified", "meeting_booked", "won", "lost", "unqualified"]).optional() });
export const AixoInput = z.object({ text: z.string().min(2).max(500), confirm: z.boolean().default(false), plan: z.any().optional() });
export const DemoInput = z.object({ pauseAtApproval: z.boolean().default(false), fresh: z.boolean().default(false), chaos: z.boolean().default(false) });
export const SimulateInboundInput = z.object({
  accountId: z.string(),
  publicationId: z.string().nullable().optional(),
  kind: z.enum(["comment", "dm"]).default("comment"),
  handle: z.string().min(1).max(60),
  text: z.string().min(1).max(1000),
  deliveryId: z.string().max(120).optional(),
});

export const PlanDraftInput = z.object({
  name: z.string().min(2).max(40).optional(),
  tagline: z.string().max(120).optional(),
  priceMinor: z.number().int().min(0).max(100_000_000).optional(),
  currency: z.string().length(3).transform((c) => c.toUpperCase()).optional(),
  interval: z.enum(["month", "year"]).optional(),
  features: z.array(z.string().min(1).max(120)).max(12).optional(),
  highlighted: z.boolean().optional(),
  contactOnly: z.boolean().optional(),
  active: z.boolean().optional(),
  ctaLabel: z.string().min(2).max(40).optional(),
});
export const CheckoutInput = z.object({
  planKey: z.string().min(2).max(40),
  email: z.string().email().nullable().optional(),
  successUrl: z.string().url().max(500),
  cancelUrl: z.string().url().max(500),
  source: z.string().max(40).default("website"),
});
export const PublishPlansInput = z.object({ successUrl: z.string().url().max(500) });
export const SimulateCheckoutInput = z.object({ email: z.string().email() });
