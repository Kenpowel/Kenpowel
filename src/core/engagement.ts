// Engagement (inbound sync, intent, replies, escalation) and Monetization
// (lead dedupe, scoring, opportunities, consent-aware follow-up, booking, billing handoff).
import type { Ctx } from "./context.js";
import { Repo, require as requirePerm, systemCtx } from "./context.js";
import type { Deps, JobContext, JobOutcome } from "./deps.js";
import { beginRun, repoFor } from "./deps.js";
import { AppError } from "./errors.js";
import { campaignLink } from "./pipeline.js";
import { enqueue } from "./queue.js";
import { IntentV1, ReplyV1, parseOrThrow } from "./schemas.js";
import { UniqueViolation } from "./store.js";
import type { Brand, Campaign, ConnectedAccount, Conversation, Lead, Meeting, Message, Platform } from "./types.js";
import { addMinutes, campaignKeyword, hmacSha256Hex, isoNow, sha256Hex, timingSafeEqualHex } from "./util.js";

// ----------------------------------------------------------------- webhooks
export interface NormalizedEvent {
  type: "comment" | "dm";
  externalId: string;
  postExternalId: string | null;
  from: { id: string; handle: string };
  text: string;
  timestamp: string;
}
export interface NormalizedWebhook {
  deliveryId: string;
  accountExternalId: string;
  platform: Platform;
  events: NormalizedEvent[];
}

export function signWebhook(secret: string, rawBody: string): string {
  return `sha256=${hmacSha256Hex(secret, rawBody)}`;
}

/**
 * Accept a provider webhook. Signature is verified over the raw body; the
 * delivery id is recorded once (duplicates are acknowledged and ignored);
 * messages are deduplicated by provider id; processing is queued.
 */
export function ingestWebhook(deps: Deps, provider: string, rawBody: string, signature: string | null): { status: "accepted" | "duplicate"; messages: number; deliveryId: string } {
  const secret = deps.ports.webhookSecret(provider);
  const expected = signWebhook(secret, rawBody);
  if (!signature || !timingSafeEqualHex(signature, expected)) throw new AppError("invalid_signature", "Webhook signature is missing or invalid");
  let body: NormalizedWebhook;
  try {
    body = JSON.parse(rawBody) as NormalizedWebhook;
  } catch {
    throw new AppError("validation_failed", "Webhook body is not JSON");
  }
  if (!body.deliveryId || !body.accountExternalId || !Array.isArray(body.events)) throw new AppError("validation_failed", "Webhook body missing deliveryId, accountExternalId or events");
  const account = deps.store.find("connected_accounts", { platform: body.platform, externalId: body.accountExternalId })[0];
  if (!account) throw new AppError("not_found", "No connected account for this webhook");
  const ctx = systemCtx(account.workspaceId, "engagement");
  const repo = new Repo(deps.store, ctx);
  return repo.tx(() => {
    try {
      repo.insert("webhook_deliveries", { provider, deliveryId: body.deliveryId, receivedAt: isoNow(), status: "accepted", payloadHash: sha256Hex(rawBody) });
    } catch (e) {
      if (e instanceof UniqueViolation) return { status: "duplicate" as const, messages: 0, deliveryId: body.deliveryId };
      throw e;
    }
    let n = 0;
    for (const ev of body.events.slice(0, 100)) {
      if (recordInbound(repo, account, ev)) n++;
    }
    return { status: "accepted" as const, messages: n, deliveryId: body.deliveryId };
  });
}

function recordInbound(repo: Repo, account: ConnectedAccount, ev: NormalizedEvent): Message | null {
  if (repo.one("messages", { provider: account.platform, externalId: ev.externalId })) return null;
  const pub = ev.postExternalId ? repo.one("publications", { externalPostId: ev.postExternalId }) : null;
  const campaign = pub ? repo.get("campaigns", pub.campaignId) : null;
  const threadKey = `${account.id}:${ev.type}:${ev.from.id}:${pub?.id ?? "direct"}`;
  let conv = repo.one("conversations", { threadKey });
  const text = ev.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, 2000); // untrusted
  if (!conv) {
    conv = repo.insert("conversations", {
      brandId: account.brandId, campaignId: campaign?.id ?? null, publicationId: pub?.id ?? null, accountId: account.id, platform: account.platform, kind: ev.type, threadKey,
      participantHandle: ev.from.handle.slice(0, 60), participantExternalId: ev.from.id, intent: null, intentConfidence: null, status: "open", assignedTo: null, leadId: null,
      lastMessageAt: ev.timestamp, demo: campaign?.demo ?? account.demo,
    });
  } else {
    conv = repo.update("conversations", conv.id, { lastMessageAt: ev.timestamp, status: conv.status === "closed" ? "open" : conv.status });
  }
  const msg = repo.insert("messages", { conversationId: conv.id, direction: "inbound", provider: account.platform, externalId: ev.externalId, text, channel: ev.type === "dm" ? "dm" : "comment", status: "received", draftedBy: null, approvedBy: null, sentAt: null });
  enqueue(repo, { queue: "engagement", type: "engagement.process", payload: { messageId: msg.id }, idempotencyKey: `engage:${msg.id}`, campaignId: campaign?.id ?? null, accountId: account.id });
  return msg;
}

function identityKeyFor(platform: Platform, externalId: string) {
  return `${platform}:${externalId}`;
}

function isSuppressed(repo: Repo, keys: string[]) {
  return keys.some((k) => !!repo.one("suppressions", { identityKey: k }));
}

const QUALIFYING = new Set(["demo_request", "purchase_intent"]);
const ESCALATE = new Set(["complaint", "sensitive"]);

export async function handleEngagement({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const msg = repo.get("messages", job.payload.messageId as string);
  const conv = repo.get("conversations", msg.conversationId);
  const account = repo.get("connected_accounts", conv.accountId);
  const brand = repo.get("brands", conv.brandId);
  const campaign = conv.campaignId ? repo.get("campaigns", conv.campaignId) : null;
  const key = identityKeyFor(conv.platform, conv.participantExternalId);
  if (isSuppressed(repo, [key])) {
    repo.update("conversations", conv.id, { status: "suppressed" });
    return { result: { suppressed: true } };
  }
  const run = beginRun(repo, campaign, "engagement", job.type, { conversationId: conv.id, kind: conv.kind }, job.id, job.attempts - 1);
  const keyword = campaign ? campaignKeyword(campaign.objective) : "DEMO";
  const { result: rawIntent, usage } = await deps.ports.llm.classify({ brand, text: msg.text, keyword });
  const intent = parseOrThrow(IntentV1, rawIntent, "Intent (intent.v1)");
  const out = await (async () => {
    if (intent.intent === "opt_out") {
      repo.tx(() => {
        try { repo.insert("suppressions", { identityKey: key, reason: "opt_out", source: `${conv.platform} ${conv.kind}` }); } catch (e) { if (!(e instanceof UniqueViolation)) throw e; }
        repo.update("conversations", conv.id, { intent: intent.intent, intentConfidence: intent.confidence, status: "suppressed" });
        if (conv.leadId) repo.update("leads", conv.leadId, { consent: null });
        repo.audit("suppression.added", "conversation", conv.id, { reason: "opt_out" }, campaign?.id ?? null, conv.demo);
      });
      return { intent: intent.intent, action: "suppressed" };
    }
    if (ESCALATE.has(intent.intent) || intent.confidence < 0.55) {
      const cm = repo.find("user_roles", { role: "community_manager" })[0] ?? repo.find("user_roles", { role: "operator" })[0];
      repo.tx(() => {
        repo.update("conversations", conv.id, { intent: intent.intent, intentConfidence: intent.confidence, status: "escalated", assignedTo: cm?.userId ?? null });
        repo.audit("conversation.escalated", "conversation", conv.id, { intent: intent.intent, reason: intent.reason }, campaign?.id ?? null, conv.demo);
      });
      return { intent: intent.intent, action: "escalated_to_human" };
    }
    if (intent.intent === "spam") {
      repo.update("conversations", conv.id, { intent: intent.intent, intentConfidence: intent.confidence, status: "closed" });
      return { intent: intent.intent, action: "closed_spam" };
    }
    const capabilities = deps.ports.social(account).capabilities(account);
    if ((conv.kind === "comment" && !capabilities.commentReply) || (conv.kind === "dm" && capabilities.dmReply === "none")) {
      // The platform offers no reply API for this channel: hand off to a person, but still capture the lead.
      return repo.tx(() => {
        const leadId = QUALIFYING.has(intent.intent) ? upsertLeadFromConversation(repo, brand, campaign, conv, intent.intent).id : conv.leadId;
        repo.update("conversations", conv.id, { intent: intent.intent, intentConfidence: intent.confidence, status: "escalated", leadId });
        repo.audit("conversation.manual_handoff", "conversation", conv.id, { platform: conv.platform, reason: `${conv.platform} has no ${conv.kind} reply API` }, campaign?.id ?? null, conv.demo);
        return { intent: intent.intent, action: "manual_handoff", leadId };
      });
    }
    const lang = /[؀-ۿ]/.test(msg.text) ? "ar" : "en";
    const link = campaign ? campaignLink(brand, campaign, account, conv.publicationId ?? undefined) : brand.landingUrl;
    const { text } = await deps.ports.llm.reply({ brand, text: msg.text, intent: intent.intent, link, lang, handle: conv.participantHandle });
    const reply = parseOrThrow(ReplyV1, { text }, "Reply (reply.v1)");
    const cap = deps.ports.social(account).capabilities(account);
    // Private follow-up only to someone who wrote to us first, where the platform allows it; otherwise a public reply with the campaign link.
    const channel: Message["channel"] = conv.kind === "dm" ? (cap.dmReply === "inbound_window" ? "dm" : "public_reply") : QUALIFYING.has(intent.intent) && cap.dmReply === "inbound_window" ? "private_reply" : "public_reply";
    return repo.tx(() => {
      let leadId: string | null = conv.leadId;
      if (QUALIFYING.has(intent.intent)) leadId = upsertLeadFromConversation(repo, brand, campaign, conv, intent.intent).id;
      const draft = repo.insert("messages", { conversationId: conv.id, direction: "outbound", provider: account.platform, externalId: `draft:${msg.id}`, text: reply.text, channel, status: "draft", draftedBy: "Engagement agent", approvedBy: null, sentAt: null });
      const auto = campaign?.mode === "automated" && brand.approvedReplyTopics.includes(intent.intent);
      repo.update("conversations", conv.id, { intent: intent.intent, intentConfidence: intent.confidence, status: auto ? conv.status : "awaiting_reply_approval", leadId });
      repo.audit("reply.drafted", "message", draft.id, { intent: intent.intent, channel, auto }, campaign?.id ?? null, conv.demo);
      if (auto) enqueue(repo, { queue: "engagement", type: "engagement.send", payload: { messageId: draft.id, approvedBy: "policy:automated" }, idempotencyKey: `send:${draft.id}`, campaignId: campaign?.id ?? null, accountId: account.id });
      return { intent: intent.intent, action: auto ? "auto_reply_queued" : "reply_awaiting_approval", channel, leadId };
    });
  })();
  run.finish("succeeded", out, usage.costMinor);
  return { result: out };
}

function upsertLeadFromConversation(repo: Repo, brand: Brand, campaign: Campaign | null, conv: Conversation, intent: string): Lead {
  const key = identityKeyFor(conv.platform, conv.participantExternalId);
  const base = intent === "demo_request" ? 70 : 60;
  let lead = repo.one("leads", { identityKey: key });
  if (lead) {
    lead = repo.update("leads", lead.id, { touches: lead.touches + 1, score: Math.min(100, Math.max(lead.score, base) + 10), stage: lead.stage === "new" ? "qualified" : lead.stage });
    repo.audit("lead.deduplicated", "lead", lead.id, { identity: "provider_id", touches: lead.touches }, campaign?.id ?? null, conv.demo);
  } else {
    try {
      lead = repo.insert("leads", {
        brandId: brand.id, identityKey: key, name: conv.participantHandle, handle: conv.participantHandle, platform: conv.platform, email: null, emailVerified: false, phone: null,
        consent: null, score: base, stage: base >= 60 ? "qualified" : "new", sourceCampaignId: campaign?.id ?? null, sourcePublicationId: conv.publicationId, touches: 1, demo: conv.demo,
      });
    } catch (e) {
      if (!(e instanceof UniqueViolation)) throw e;
      lead = repo.one("leads", { identityKey: key })!;
    }
    repo.audit("lead.created", "lead", lead.id, { source: conv.platform, intent }, campaign?.id ?? null, conv.demo);
  }
  repo.insert("attribution_touches", {
    leadId: lead.id, campaignId: campaign?.id ?? null, publicationId: conv.publicationId, kind: conv.kind === "dm" ? "dm" : "comment",
    utm: campaign ? { utm_source: conv.platform, utm_medium: "social", utm_campaign: campaign.slug, utm_content: conv.publicationId ?? "" } : {},
    rule: "last_social_touch_before_booking", at: isoNow(),
  });
  if (campaign) {
    if (!repo.one("opportunities", { leadId: lead.id, campaignId: campaign.id })) {
      try {
        repo.insert("opportunities", { leadId: lead.id, campaignId: campaign.id, publicationId: conv.publicationId, name: `${brand.name} · ${lead.handle}`, valueMinor: 450000, currency: brand.currency, stage: "open", paymentLinkUrl: null, paymentLinkStatus: "none", collectedMinor: 0 });
      } catch (e) { if (!(e instanceof UniqueViolation)) throw e; }
    }
    if (campaign.demo) enqueue(repo, { queue: "engagement", type: "demo.book", payload: { leadId: lead.id, campaignId: campaign.id }, idempotencyKey: `demo-book:${lead.id}:${campaign.id}`, campaignId: campaign.id });
  }
  return lead;
}

export function decideReply(deps: Deps, ctx: Ctx, messageId: string, decision: "approve" | "reject", text?: string) {
  requirePerm(ctx, "inbox.reply");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const m = repo.get("messages", messageId);
    if (m.direction !== "outbound") throw new AppError("conflict", "Only drafted replies can be approved");
    if (m.status === "sent" || m.status === "approved") return m; // idempotent
    if (m.status !== "draft") throw new AppError("conflict", `Reply is ${m.status}`);
    if (decision === "reject") {
      repo.update("conversations", m.conversationId, { status: "open" });
      return repo.update("messages", m.id, { status: "rejected" });
    }
    const updated = repo.update("messages", m.id, { status: "approved", approvedBy: ctx.userName, text: text ?? m.text });
    const conv = repo.get("conversations", m.conversationId);
    enqueue(repo, { queue: "engagement", type: "engagement.send", payload: { messageId: m.id, approvedBy: ctx.userName }, idempotencyKey: `send:${m.id}`, campaignId: conv.campaignId, accountId: conv.accountId });
    repo.audit("reply.approved", "message", m.id, {}, conv.campaignId, conv.demo);
    return updated;
  });
}

export async function handleSend({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const m = repo.get("messages", job.payload.messageId as string);
  if (m.status === "sent") return { result: { skipped: "already_sent" } };
  const conv = repo.get("conversations", m.conversationId);
  const account = repo.get("connected_accounts", conv.accountId);
  if (account.paused) return { defer: { ms: 60_000, reason: "Account paused" } };
  if (isSuppressed(repo, [identityKeyFor(conv.platform, conv.participantExternalId)])) {
    repo.update("messages", m.id, { status: "failed" });
    repo.update("conversations", conv.id, { status: "suppressed" });
    return { result: { suppressed: true } };
  }
  const inbound = repo.find("messages", { conversationId: conv.id, direction: "inbound" }, { orderBy: "createdAt", desc: true })[0];
  const res = account.mode === "dry_run"
    ? { externalId: `dry_reply_${m.id}` }
    : await deps.ports.social(account).reply({ account, channel: m.channel === "comment" ? "public_reply" : (m.channel as "public_reply" | "private_reply" | "dm"), targetExternalId: inbound?.externalId ?? "", text: m.text, idempotencyKey: `reply:${m.id}` });
  repo.tx(() => {
    repo.update("messages", m.id, { status: "sent", externalId: res.externalId, sentAt: isoNow(), approvedBy: m.approvedBy ?? (job.payload.approvedBy as string) });
    repo.update("conversations", conv.id, { status: "replied" });
    repo.audit("reply.sent", "message", m.id, { channel: m.channel, dryRun: account.mode === "dry_run" }, conv.campaignId, conv.demo);
  });
  return { result: { sent: res.externalId } };
}

// ---------------------------------------------------------------- monetization
export function updateLead(deps: Deps, ctx: Ctx, leadId: string, patch: { email?: string; emailVerified?: boolean; consentMarketing?: boolean; stage?: Lead["stage"] }) {
  requirePerm(ctx, "crm.write");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    let lead = repo.get("leads", leadId);
    const email = patch.email ? patch.email.trim().toLowerCase() : lead.email;
    const verified = patch.emailVerified ?? lead.emailVerified;
    lead = repo.update("leads", lead.id, {
      email, emailVerified: verified, stage: patch.stage ?? lead.stage,
      consent: patch.consentMarketing === undefined ? lead.consent : patch.consentMarketing ? { marketing: true, source: `Recorded by ${ctx.userName}`, at: isoNow() } : null,
    });
    // Dedupe on normalized verified identifiers: merge into the earliest lead with the same verified email.
    if (email && verified) {
      const twin = repo.find("leads", { email, emailVerified: true }).filter((l) => l.id !== lead.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
      if (twin) {
        for (const t of repo.find("attribution_touches", { leadId: lead.id })) repo.update("attribution_touches", t.id, { leadId: twin.id });
        for (const c of repo.find("conversations", { leadId: lead.id })) repo.update("conversations", c.id, { leadId: twin.id });
        for (const o of repo.find("opportunities", { leadId: lead.id })) {
          // One opportunity per lead per campaign: a duplicate from the merged lead is closed, not double-counted.
          if (repo.one("opportunities", { leadId: twin.id, campaignId: o.campaignId })) repo.update("opportunities", o.id, { stage: "lost", name: `${o.name} (merged duplicate)` });
          else repo.update("opportunities", o.id, { leadId: twin.id });
        }
        for (const m of repo.find("meetings", { leadId: lead.id })) repo.update("meetings", m.id, { leadId: twin.id });
        repo.update("leads", twin.id, { touches: twin.touches + lead.touches, score: Math.max(twin.score, lead.score), consent: twin.consent ?? lead.consent });
        repo.update("leads", lead.id, { stage: "unqualified", name: `${lead.name} (merged)` });
        repo.audit("lead.merged", "lead", lead.id, { into: twin.id, on: "verified_email" });
        return repo.get("leads", twin.id);
      }
    }
    return lead;
  });
}

const DUBAI_OFFSET_MIN = 240;

/** Next free 30-minute slots in business hours (Mon-Fri 09:00-17:00 Asia/Dubai), honoring calendar and existing meetings. */
export async function suggestSlots(deps: Deps, ctx: Ctx, count = 6, durationMin = 30): Promise<{ ownerUserId: string; slots: string[] }> {
  const repo = repoFor(deps, ctx);
  const owner = ownerFor(repo);
  const from = new Date(deps.ports.clock.now());
  const to = new Date(from.getTime() + 14 * 86400000);
  const busy = await deps.ports.calendar.busy({ workspaceId: ctx.workspaceId, ownerUserId: owner, from: from.toISOString(), to: to.toISOString() });
  const meetings = repo.find("meetings", { ownerUserId: owner, status: "confirmed" });
  const slots: string[] = [];
  const t = new Date(Math.ceil(from.getTime() / 1800000) * 1800000 + 3600000);
  while (slots.length < count && t < to) {
    const local = new Date(t.getTime() + DUBAI_OFFSET_MIN * 60000);
    const dow = local.getUTCDay(), h = local.getUTCHours();
    const start = t.toISOString(), end = addMinutes(start, durationMin);
    const free = !busy.some((b) => b.start < end && b.end > start) && !meetings.some((m) => m.slotStart < end && m.slotEnd > start);
    if (dow >= 1 && dow <= 5 && h >= 9 && h < 17 && free) slots.push(start);
    t.setTime(t.getTime() + 1800000);
  }
  return { ownerUserId: owner, slots };
}

function ownerFor(repo: Repo): string {
  return (repo.find("user_roles", { role: "operator" })[0] ?? repo.find("user_roles", { role: "owner" })[0])!.userId;
}

export async function bookMeeting(deps: Deps, ctx: Ctx, leadId: string, slotStart: string, durationMin = 30): Promise<{ meeting: Meeting; created: boolean }> {
  requirePerm(ctx, "crm.write");
  const repo = repoFor(deps, ctx);
  const lead = repo.get("leads", leadId);
  const key = `book:${lead.id}:${slotStart}`;
  const existing = repo.one("meetings", { idempotencyKey: key }) ?? repo.find("meetings", { leadId: lead.id, status: "confirmed" })[0];
  if (existing) return { meeting: existing, created: false };
  if (isSuppressed(repo, [lead.identityKey])) throw new AppError("suppressed", "This contact opted out; do not book on their behalf");
  const owner = ownerFor(repo);
  const end = addMinutes(slotStart, durationMin);
  const busy = await deps.ports.calendar.busy({ workspaceId: ctx.workspaceId, ownerUserId: owner, from: slotStart, to: end });
  const clash = busy.length > 0 || repo.find("meetings", { ownerUserId: owner, status: "confirmed" }).some((m) => m.slotStart < end && m.slotEnd > slotStart);
  if (clash) {
    const { slots } = await suggestSlots(deps, ctx, 3, durationMin);
    throw new AppError("booking_conflict", "That time is no longer available", { suggestions: slots });
  }
  const evt = await deps.ports.calendar.createEvent({ ownerUserId: owner, start: slotStart, end, title: `Discovery call · ${lead.handle}`, idempotencyKey: key });
  return repo.tx(() => {
    const opp = repo.find("opportunities", { leadId: lead.id }, { orderBy: "createdAt", desc: true })[0] ?? null;
    let meeting: Meeting;
    try {
      meeting = repo.insert("meetings", { leadId: lead.id, opportunityId: opp?.id ?? null, campaignId: lead.sourceCampaignId, ownerUserId: owner, slotStart, slotEnd: end, status: "confirmed", slotKey: `${owner}:${slotStart}`, calendarEventId: evt.eventId, idempotencyKey: key });
    } catch (e) {
      if (e instanceof UniqueViolation) {
        const same = repo.one("meetings", { idempotencyKey: key });
        if (same) return { meeting: same, created: false };
        throw new AppError("booking_conflict", "That time was just booked by someone else");
      }
      throw e;
    }
    repo.update("leads", lead.id, { stage: "meeting_booked" });
    repo.insert("attribution_touches", { leadId: lead.id, campaignId: lead.sourceCampaignId, publicationId: lead.sourcePublicationId, kind: "booking", utm: {}, rule: "last_social_touch_before_booking", at: isoNow() });
    repo.audit("meeting.booked", "meeting", meeting.id, { slotStart }, lead.sourceCampaignId, lead.demo);
    return { meeting, created: true };
  });
}

export async function handleDemoBook({ deps, repo, job }: JobContext): Promise<JobOutcome> {
  const lead = repo.get("leads", job.payload.leadId as string);
  const campaign = repo.get("campaigns", job.payload.campaignId as string);
  const run = beginRun(repo, campaign, "monetization", job.type, { leadId: lead.id }, job.id);
  const { slots } = await suggestSlots(deps, repo.ctx, 1);
  if (!slots.length) throw new AppError("booking_conflict", "No free slots in the next two weeks");
  const { meeting, created } = await bookMeeting(deps, { ...repo.ctx, role: "owner" }, lead.id, slots[0]);
  run.finish("succeeded", { meetingId: meeting.id, slotStart: meeting.slotStart, created });
  return { result: { meetingId: meeting.id, created } };
}

export async function requestPaymentLink(deps: Deps, ctx: Ctx, opportunityId: string) {
  requirePerm(ctx, "billing.request");
  const repo = repoFor(deps, ctx);
  const opp = repo.get("opportunities", opportunityId);
  if (opp.paymentLinkStatus === "created") return opp;
  const ws = repo.get("workspaces", ctx.workspaceId);
  const isFinance = ctx.role === "owner" || (ws.financeApproverUserId && ws.financeApproverUserId === ctx.userId);
  if (!isFinance) {
    repo.audit("billing.payment_link_requested", "opportunity", opp.id, {}, opp.campaignId);
    return repo.update("opportunities", opp.id, { paymentLinkStatus: "pending_finance_approval" });
  }
  return createLink(deps, repo, opp.id);
}

export async function approvePaymentLink(deps: Deps, ctx: Ctx, opportunityId: string) {
  requirePerm(ctx, "billing.approve");
  const repo = repoFor(deps, ctx);
  const opp = repo.get("opportunities", opportunityId);
  if (opp.paymentLinkStatus === "created") return opp;
  return createLink(deps, repo, opp.id);
}

async function createLink(deps: Deps, repo: Repo, oppId: string) {
  const opp = repo.get("opportunities", oppId);
  const link = await deps.ports.billing.createPaymentLink({ amountMinor: opp.valueMinor, currency: opp.currency, description: opp.name, idempotencyKey: `paylink:${opp.id}` });
  repo.audit("billing.payment_link_created", "opportunity", opp.id, { provider: deps.ports.billing.name }, opp.campaignId);
  return repo.update("opportunities", opp.id, { paymentLinkStatus: "created", paymentLinkUrl: link.url });
}

/** Consent-aware follow-up: only to leads with recorded marketing consent, not suppressed, on a channel that allows it. */
export function draftFollowUp(deps: Deps, ctx: Ctx, leadId: string) {
  requirePerm(ctx, "crm.write");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    const lead = repo.get("leads", leadId);
    if (isSuppressed(repo, [lead.identityKey])) throw new AppError("suppressed", "Contact opted out; follow-ups are blocked");
    if (!lead.consent?.marketing) throw new AppError("suppressed", "No recorded marketing consent for this lead; reply only when they write to you");
    const conv = repo.find("conversations", { leadId: lead.id }, { orderBy: "lastMessageAt", desc: true })[0];
    if (!conv) throw new AppError("unsupported_capability", "No conversation channel for this lead");
    const account = repo.get("connected_accounts", conv.accountId);
    const cap = deps.ports.social(account).capabilities(account);
    if (cap.dmReply === "none") throw new AppError("unsupported_capability", `${account.platform} has no private messaging; follow up by email or manual handoff`);
    const msg = repo.insert("messages", { conversationId: conv.id, direction: "outbound", provider: account.platform, externalId: `draft:fu:${lead.id}:${Date.now()}`, text: `Hi ${lead.handle}, following up on the walkthrough. Want to pick a time? ${repo.get("brands", lead.brandId).landingUrl}`, channel: "dm", status: "draft", draftedBy: "Monetization agent", approvedBy: null, sentAt: null });
    repo.update("conversations", conv.id, { status: "awaiting_reply_approval" });
    return msg;
  });
}

export function simulateInboundPayload(account: ConnectedAccount, postExternalId: string | null, kind: "comment" | "dm", handle: string, text: string, deliveryId: string): NormalizedWebhook {
  const fromId = `fx_user_${sha256Hex(handle).slice(0, 10)}`;
  return {
    deliveryId, accountExternalId: account.externalId, platform: account.platform,
    events: [{ type: kind, externalId: `fx_msg_${sha256Hex(deliveryId + text).slice(0, 14)}`, postExternalId, from: { id: fromId, handle }, text, timestamp: isoNow() }],
  };
}
