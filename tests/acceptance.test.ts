// Acceptance tests from the build scope. Run with `npm test`.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Ctx } from "../src/core/context.js";
import { signWebhook, simulateInboundPayload } from "../src/core/engagement.js";
import type { Engine } from "../src/core/engine.js";
import { AppError } from "../src/core/errors.js";
import { FixtureLLM } from "../src/core/providers/fixtures.js";
import { FIXTURE_WEBHOOK_SECRET, createEngine } from "../src/core/runtime.js";
import { SEED, seed } from "../src/core/seed.js";
import type { Campaign } from "../src/core/types.js";

function setup(opts: Parameters<typeof createEngine>[0] = {}) {
  const e = createEngine({ quiet: true, ...opts });
  seed(e.store);
  const as = (u: keyof typeof SEED.users): Ctx => e.ctxForUser(SEED.users[u]);
  return { e, op: as("operator"), owner: as("owner"), reviewer: as("reviewer"), cm: as("community_manager"), analyst: as("analyst"), other: as("other") };
}

async function expectErr(p: unknown | Promise<unknown>, code: string) {
  try {
    await (typeof p === "function" ? (p as () => unknown)() : p);
  } catch (err) {
    assert.ok(err instanceof AppError, `expected AppError, got ${err}`);
    assert.equal(err.code, code, err.message);
    return err;
  }
  assert.fail(`expected error ${code}`);
}

/** An assisted campaign on the two fixture accounts, run up to the approval gate. */
async function toApproval(e: Engine, op: Ctx, extra: Partial<Record<string, unknown>> = {}): Promise<Campaign> {
  const c = e.createCampaign(op, {
    brandId: SEED.brandId, name: "Acceptance campaign", objective: "Book walkthroughs. Keyword DEMO.", offer: "Free walkthrough", audience: "UAE SME owners",
    markets: ["Dubai"], languages: ["en", "ar"], channels: [SEED.igDemo, SEED.ytDemo], mode: "assisted", autoStart: true, ...extra,
  });
  await e.drain(15_000);
  return e.repo(op).get("campaigns", c.id);
}

function pendingApproval(e: Engine, ctx: Ctx, campaignId: string) {
  return e.repo(ctx).find("approvals", { campaignId, status: "pending" })[0];
}

async function publishCampaign(e: Engine, op: Ctx) {
  const c = await toApproval(e, op);
  e.decideApproval(op, pendingApproval(e, op, c.id).id, "approved", "ok");
  await e.drain(15_000, ["publish"]);
  return e.repo(op).get("campaigns", c.id);
}

function inbound(e: Engine, accountId: string, postExternalId: string | null, handle: string, text: string, deliveryId: string) {
  const acc = e.store.get("connected_accounts", accountId)!;
  const body = JSON.stringify(simulateInboundPayload(acc, postExternalId, "comment", handle, text, deliveryId));
  return e.ingestWebhook(acc.platform, body, signWebhook(FIXTURE_WEBHOOK_SECRET, body));
}

describe("end to end", () => {
  test("Run Demo produces every artifact and replay creates no duplicates", async () => {
    const { e, op } = setup();
    const { campaign } = e.runDemo(op, {});
    await e.drain(20_000);
    const st = e.demoStatus(op);
    for (const s of st.steps) assert.ok(s.done, `step not done: ${s.label}`);
    assert.equal(st.campaign?.state, "published");
    const r = await e.replayDemo(op, campaign.id);
    assert.equal(r.duplicatesCreated, 0);
    assert.deepEqual(r.before, r.after);
    // Calling Run Demo again returns the existing run rather than creating records.
    assert.equal(e.runDemo(op, {}).created, false);
  });

  test("assisted campaign waits for a human approval, then publishes one post per account", async () => {
    const { e, op } = setup();
    const c = await toApproval(e, op);
    assert.equal(c.state, "awaiting_approval");
    assert.equal(e.repo(op).count("publications", { campaignId: c.id }), 0);
    e.decideApproval(op, pendingApproval(e, op, c.id).id, "approved", "");
    await e.drain(10_000, ["publish"]);
    const pubs = e.repo(op).find("publications", { campaignId: c.id });
    assert.equal(pubs.length, 2);
    assert.ok(pubs.every((p) => p.status === "published" && p.externalPostId));
    assert.equal(e.repo(op).get("campaigns", c.id).state, "published");
  });

  test("manual mode stops after each stage until the operator starts the next", async () => {
    const { e, op } = setup();
    const c = await toApproval(e, op, { mode: "manual" });
    assert.equal(c.state, "researching");
    assert.equal(e.repo(op).count("content_versions", { campaignId: c.id }), 0);
    e.rerunStage(op, c.id, "content");
    await e.drain(5000);
    assert.equal(e.repo(op).count("content_versions", { campaignId: c.id }), 1);
  });
});

describe("approvals", () => {
  test("rejection keeps posts unscheduled; an edit invalidates the old approval and requests a new one", async () => {
    const { e, op, reviewer } = setup();
    const c = await toApproval(e, op);
    const a1 = pendingApproval(e, op, c.id);
    e.decideApproval(reviewer, a1.id, "rejected", "Hook too generic");
    assert.equal(e.repo(op).count("publications", { campaignId: c.id }), 0);
    const cv = e.repo(op).find("content_versions", { campaignId: c.id })[0];
    const edited = e.editContent(reviewer, cv.id, { captions: [{ accountId: SEED.igDemo, en: "Sharper caption for SME owners in Dubai. Comment DEMO." }] });
    assert.equal(edited.version, 2);
    await e.drain(5000);
    const approvals = e.repo(op).find("approvals", { campaignId: c.id });
    const pending = approvals.filter((a) => a.status === "pending");
    assert.equal(pending.length, 1);
    assert.equal(pending[0].contentVersionId, edited.id);
    assert.equal(e.repo(op).get("content_versions", cv.id).supersededBy, edited.id, "old version kept and linked");
  });

  test("an approval requested before an edit can no longer be used", async () => {
    const { e, op } = setup();
    const c = await toApproval(e, op);
    const a1 = pendingApproval(e, op, c.id);
    const cv = e.repo(op).find("content_versions", { campaignId: c.id })[0];
    e.editContent(op, cv.id, { selectedHookId: cv.hooks[cv.hooks.length - 1].id });
    await expectErr(() => e.decideApproval(op, a1.id, "approved", ""), "conflict"); // already invalidated by the edit
    assert.equal(e.repo(op).get("approvals", a1.id).status, "invalidated");
  });

  test("a claim outside the allowed list blocks approval until reviewed", async () => {
    const { e, op } = setup();
    e.store.update("brands", SEED.brandId, { allowedClaims: [] });
    const llm = new FixtureLLM();
    const orig = llm.content.bind(llm);
    llm.content = async (i) => {
      const r = await orig(i);
      r.draft.claims = ["Fastest courier in the UAE"];
      return r;
    };
    const e2 = createEngine({ quiet: true, store: e.store, ports: { llm } });
    const c = await toApproval(e2, op, { mode: "automated" });
    assert.equal(c.state, "awaiting_approval", "automated mode routes the exception to an operator");
    const a = pendingApproval(e2, op, c.id);
    await expectErr(() => e2.decideApproval(op, a.id, "approved", ""), "approval_required");
  });
});

describe("distribution", () => {
  test("attempted double publishing creates one post", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const before = e.store.count("fixture_posts");
    for (const p of e.repo(op).find("publications", { campaignId: c.id })) {
      await expectErr(() => e.retryPublication(op, p.id), "conflict");
      e.schedulerTick();
    }
    // Re-approving the same version cannot schedule a second publication row.
    await e.drain(3000);
    assert.equal(e.store.count("fixture_posts"), before);
    assert.equal(e.repo(op).count("publications", { campaignId: c.id }), 2);
  });

  test("ambiguous timeout is reconciled with the provider before any retry", async () => {
    const { e, op } = setup();
    e.store.update("connected_accounts", SEED.igDemo, { fixtureBehavior: "timeout_once" });
    const c = await publishCampaign(e, op);
    const ig = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    assert.equal(ig.status, "published");
    assert.equal(e.store.find("fixture_posts", { accountId: SEED.igDemo }).length, 1, "exactly one post on the provider");
    assert.ok(e.repo(op).find("audit_events", { entityId: ig.id }).some((a) => a.action === "publication.reconciled"));
  });

  test("429 is retried after Retry-After and succeeds", async () => {
    const { e, op } = setup();
    e.store.update("connected_accounts", SEED.ytDemo, { fixtureBehavior: "rate_limit_once" });
    const c = await publishCampaign(e, op);
    const yt = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.ytDemo })!;
    assert.equal(yt.status, "published");
    const job = e.repo(op).find("jobs", { type: "distribution.publish" }).find((j) => j.payload.publicationId === yt.id)!;
    const attempts = e.repo(op).find("job_attempts", { jobId: job.id }, { orderBy: "createdAt" });
    assert.equal(attempts[0].status, "retry_scheduled");
    assert.ok((attempts[0].retryAfterMs ?? 0) >= 1200);
  });

  test("partial failure keeps the successful destination and retries only the failed one", async () => {
    const { e, op } = setup();
    e.store.update("connected_accounts", SEED.ytDemo, { fixtureBehavior: "fail" });
    const c = await publishCampaign(e, op);
    assert.equal(c.state, "partially_failed");
    const ig = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    const yt = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.ytDemo })!;
    assert.equal(ig.status, "published");
    assert.equal(yt.status, "failed");
    e.store.update("connected_accounts", SEED.ytDemo, { fixtureBehavior: "ok" });
    e.retryPublication(op, yt.id);
    await e.drain(5000, ["publish"]);
    assert.equal(e.repo(op).get("publications", yt.id).status, "published");
    assert.equal(e.repo(op).get("publications", ig.id).externalPostId, ig.externalPostId, "successful destination untouched");
    assert.equal(e.store.find("fixture_posts", { accountId: SEED.igDemo }).length, 1);
    assert.equal(e.repo(op).get("campaigns", c.id).state, "published");
  });

  test("expired credentials fail that destination, mark the account, and block retry until reconnect", async () => {
    const { e, op } = setup();
    e.store.update("connected_accounts", SEED.igDemo, { fixtureBehavior: "auth_expired" });
    const c = await publishCampaign(e, op);
    const ig = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    assert.equal(ig.status, "failed");
    assert.equal(e.store.get("connected_accounts", SEED.igDemo)!.status, "expired");
    await expectErr(() => e.retryPublication(op, ig.id), "credentials_expired");
    e.updateAccount(op, SEED.igDemo, { reconnect: true });
    e.retryPublication(op, ig.id);
    await e.drain(5000, ["publish"]);
    assert.equal(e.repo(op).get("publications", ig.id).status, "published");
  });

  test("a paused account holds its posts; resuming publishes them", async () => {
    const { e, op } = setup();
    e.updateAccount(op, SEED.ytDemo, { paused: true });
    const c = await publishCampaign(e, op);
    const yt = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.ytDemo })!;
    assert.equal(yt.status, "scheduled");
    assert.equal(e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!.status, "published");
    e.updateAccount(op, SEED.ytDemo, { paused: false });
    for (const j of e.store.find("jobs", { status: "queued" })) e.store.update("jobs", j.id, { runAfter: new Date().toISOString() });
    await e.drain(5000, ["publish"]);
    assert.equal(e.repo(op).get("publications", yt.id).status, "published");
  });

  test("a paused campaign defers work without consuming attempts; cancel stops unpublished jobs", async () => {
    const { e, op } = setup();
    const c = e.createCampaign(op, { brandId: SEED.brandId, name: "Pause test", objective: "Keyword DEMO", offer: "Walkthrough", audience: "SMEs", markets: ["Dubai"], languages: ["en"], channels: [SEED.igDemo], autoStart: true });
    e.updateCampaign(op, c.id, { paused: true });
    await e.drain(1500);
    assert.equal(e.repo(op).count("briefs", { campaignId: c.id }), 0);
    const job = e.repo(op).one("jobs", { campaignId: c.id, type: "research.brief" })!;
    assert.equal(job.status, "queued");
    assert.equal(job.attempts, 0);
    const r = e.cancelCampaign(op, c.id);
    assert.ok(r.cancelled >= 1);
    assert.equal(e.repo(op).get("jobs", job.id).status, "cancelled");
  });

  test("exhausted retries land in dead letters and can be replayed", async () => {
    const { e, op } = setup();
    const llm = new FixtureLLM();
    let fail = true;
    const orig = llm.brief.bind(llm);
    llm.brief = async (i) => {
      if (fail) throw new Error("network down");
      return orig(i);
    };
    const e2 = createEngine({ quiet: true, store: e.store, ports: { llm } });
    const c = e2.createCampaign(op, { brandId: SEED.brandId, name: "DLQ", objective: "Keyword DEMO", offer: "x x x", audience: "SMEs", markets: ["Dubai"], languages: ["en"], channels: [SEED.igDemo], autoStart: true });
    const job = e2.repo(op).one("jobs", { campaignId: c.id })!;
    e2.store.update("jobs", job.id, { maxAttempts: 2 });
    for (let i = 0; i < 2; i++) {
      for (const j of e2.store.find("jobs", { status: "queued" })) e2.store.update("jobs", j.id, { runAfter: new Date().toISOString() });
      await e2.processOne();
    }
    assert.equal(e2.repo(op).get("jobs", job.id).status, "dead");
    fail = false;
    e2.replayJob(op, job.id);
    await e2.drain(5000);
    assert.equal(e2.repo(op).count("briefs", { campaignId: c.id }), 1);
  });
});

describe("engagement and CRM", () => {
  test("duplicate webhook delivery is ignored", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    const a = inbound(e, SEED.igDemo, pub.externalPostId, "sara.ops", "DEMO please", "dlv-1");
    const b = inbound(e, SEED.igDemo, pub.externalPostId, "sara.ops", "DEMO please", "dlv-1");
    assert.equal(a.status, "accepted");
    assert.equal(b.status, "duplicate");
    assert.equal(e.repo(op).count("messages"), 1);
  });

  test("invalid webhook signatures are rejected", async () => {
    const { e } = setup();
    const acc = e.store.get("connected_accounts", SEED.igDemo)!;
    const body = JSON.stringify(simulateInboundPayload(acc, null, "comment", "x", "DEMO", "dlv-bad"));
    await expectErr(() => e.ingestWebhook("instagram", body, "sha256=deadbeef"), "invalid_signature");
    await expectErr(() => e.ingestWebhook("instagram", body, null), "invalid_signature");
  });

  test("keyword comment: reply drafted with campaign link, approved once, one lead created", async () => {
    const { e, op, cm } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    inbound(e, SEED.igDemo, pub.externalPostId, "sara.ops", "DEMO please", "dlv-2");
    await e.drain(5000, ["engagement"]);
    const conv = e.repo(op).find("conversations")[0];
    assert.equal(conv.intent, "demo_request");
    assert.equal(conv.status, "awaiting_reply_approval");
    const draft = e.repo(op).one("messages", { conversationId: conv.id, direction: "outbound" })!;
    assert.match(draft.text, /utm_campaign=/);
    assert.equal(draft.channel, "private_reply", "Instagram comment with buying intent gets a private reply");
    e.decideReply(cm, draft.id, "approve");
    e.decideReply(cm, draft.id, "approve");
    await e.drain(3000, ["engagement"]);
    assert.equal(e.repo(op).get("messages", draft.id).status, "sent");
    assert.equal(e.repo(op).count("jobs", { type: "engagement.send" }), 1);
    assert.equal(e.repo(op).count("leads"), 1);
    assert.equal(e.repo(op).count("opportunities"), 1);
  });

  test("YouTube comments get a public reply (no private messaging)", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.ytDemo })!;
    inbound(e, SEED.ytDemo, pub.externalPostId, "yt.viewer", "DEMO", "dlv-yt");
    await e.drain(3000, ["engagement"]);
    const draft = e.repo(op).find("messages", { direction: "outbound" })[0];
    assert.equal(draft.channel, "public_reply");
  });

  test("opt-out suppresses the contact and blocks replies, follow-ups and bookings", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    inbound(e, SEED.igDemo, pub.externalPostId, "noor", "DEMO", "dlv-3");
    await e.drain(3000, ["engagement"]);
    const lead = e.repo(op).find("leads")[0];
    inbound(e, SEED.igDemo, pub.externalPostId, "noor", "stop", "dlv-4");
    await e.drain(3000, ["engagement"]);
    assert.equal(e.repo(op).count("suppressions"), 1);
    inbound(e, SEED.igDemo, pub.externalPostId, "noor", "DEMO again", "dlv-5");
    await e.drain(3000, ["engagement"]);
    assert.equal(e.repo(op).one("conversations", { participantHandle: "noor" })!.status, "suppressed");
    await expectErr(() => e.draftFollowUp(op, lead.id), "suppressed");
    const { slots } = await e.suggestSlots(op);
    await expectErr(e.bookMeeting(op, lead.id, slots[0]), "suppressed");
  });

  test("complaints and sensitive topics escalate to a person without an automatic reply", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    inbound(e, SEED.igDemo, pub.externalPostId, "angry", "Worst service, my parcel never arrived", "dlv-6");
    await e.drain(3000, ["engagement"]);
    const conv = e.repo(op).find("conversations")[0];
    assert.equal(conv.status, "escalated");
    assert.equal(conv.assignedTo, SEED.users.community_manager);
    assert.equal(e.repo(op).count("messages", { direction: "outbound" }), 0);
  });

  test("duplicate leads: same person twice updates one lead; verified emails merge separate leads", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const ig = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    const yt = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.ytDemo })!;
    inbound(e, SEED.igDemo, ig.externalPostId, "sara.ops", "DEMO", "dlv-7");
    inbound(e, SEED.igDemo, ig.externalPostId, "sara.ops", "how much does it cost?", "dlv-8");
    await e.drain(3000, ["engagement"]);
    assert.equal(e.repo(op).count("leads"), 1);
    assert.equal(e.repo(op).find("leads")[0].touches, 2);
    inbound(e, SEED.ytDemo, yt.externalPostId, "Sara Ops Channel", "DEMO", "dlv-9");
    await e.drain(3000, ["engagement"]);
    const [l1, l2] = e.repo(op).find("leads", {}, { orderBy: "createdAt" });
    assert.ok(l1 && l2);
    e.updateLead(op, l1.id, { email: "Sara@Example.com", emailVerified: true });
    const survivor = e.updateLead(op, l2.id, { email: "sara@example.com ", emailVerified: true });
    assert.equal(survivor.id, l1.id);
    assert.equal(e.repo(op).get("leads", l2.id).stage, "unqualified");
    assert.equal(e.repo(op).find("attribution_touches", { leadId: l2.id }).length, 0, "touches moved to the surviving lead");
  });

  test("booking conflict returns free alternatives; booking is confirmed exactly once", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    inbound(e, SEED.igDemo, pub.externalPostId, "a.lead", "DEMO", "dlv-10");
    inbound(e, SEED.igDemo, pub.externalPostId, "b.lead", "DEMO", "dlv-11");
    await e.drain(3000, ["engagement"]);
    const [a, b] = e.repo(op).find("leads");
    const busy = e.store.find("calendar_busy", { workspaceId: SEED.workspaceId })[0];
    const err = await expectErr(e.bookMeeting(op, a.id, busy.start), "booking_conflict");
    assert.ok(Array.isArray(err.details?.suggestions) && (err.details!.suggestions as string[]).length > 0);
    const { slots } = await e.suggestSlots(op);
    const first = await e.bookMeeting(op, a.id, slots[0]);
    const again = await e.bookMeeting(op, a.id, slots[0]);
    assert.equal(first.created, true);
    assert.equal(again.created, false);
    assert.equal(again.meeting.id, first.meeting.id);
    await expectErr(e.bookMeeting(op, b.id, slots[0]), "booking_conflict");
    assert.equal(e.repo(op).count("meetings"), 1);
  });

  test("payment links need finance approval unless the requester is the finance approver", async () => {
    const { e, op, owner } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    inbound(e, SEED.igDemo, pub.externalPostId, "buyer", "DEMO", "dlv-12");
    await e.drain(3000, ["engagement"]);
    const opp = e.repo(op).find("opportunities")[0];
    const pending = await e.requestPaymentLink(op, opp.id);
    assert.equal(pending.paymentLinkStatus, "pending_finance_approval");
    assert.equal(pending.paymentLinkUrl, null);
    await expectErr(e.approvePaymentLink(op, opp.id), "forbidden");
    const done = await e.approvePaymentLink(owner, opp.id);
    assert.equal(done.paymentLinkStatus, "created");
    assert.ok(done.paymentLinkUrl);
  });
});

describe("analytics", () => {
  test("missing platform metrics are flagged, not zero-filled", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    for (const j of e.store.find("jobs", { status: "queued" })) e.store.update("jobs", j.id, { runAfter: new Date().toISOString() });
    await e.drain(5000);
    const snaps = e.repo(op).find("metric_snapshots", { campaignId: c.id });
    const ig = snaps.find((s) => s.platform === "instagram")!;
    const yt = snaps.find((s) => s.platform === "youtube")!;
    assert.equal(ig.metrics.avgWatchPct, null);
    assert.ok(ig.missing.some((m) => m.metric === "avgWatchPct"));
    assert.equal(yt.metrics.linkClicks, null);
    assert.ok(yt.missing.some((m) => m.metric === "linkClicks"));
    const report = e.analytics(op, { campaignId: c.id }).reports[0];
    assert.ok(report.missingMetrics.length >= 3);
    assert.ok(report.freshness);
  });

  test("experiment is tied to its source campaign, carries sample size, and feeds the next brief when accepted", async () => {
    const { e, op, analyst } = setup();
    const c = await publishCampaign(e, op);
    for (const j of e.store.find("jobs", { status: "queued" })) e.store.update("jobs", j.id, { runAfter: new Date().toISOString() });
    await e.drain(5000);
    const exp = e.repo(op).find("experiments")[0];
    assert.equal(exp.sourceCampaignId, c.id);
    assert.ok(exp.sampleSize > 0);
    assert.equal(exp.denominator, "views");
    assert.ok(["low_sample", "moderate", "adequate"].includes(exp.uncertainty));
    e.decideExperiment(analyst, exp.id, "accepted");
    const next = e.createCampaign(op, { brandId: SEED.brandId, name: "Next run", objective: "Keyword DEMO", offer: "Walkthrough", audience: "SMEs", markets: ["Dubai"], languages: ["en"], channels: [SEED.igDemo], autoStart: true });
    await e.drain(5000, ["pipeline"]);
    const brief = e.repo(op).find("briefs", { campaignId: next.id })[0];
    assert.deepEqual(brief.appliedExperimentIds, [exp.id]);
    assert.equal(e.repo(op).get("experiments", exp.id).appliedToCampaignId, next.id);
    assert.ok(e.repo(op).find("research_sources", { briefId: brief.id }).some((s) => s.kind === "experiment"));
  });

  test("money is reported per currency and never summed across currencies", async () => {
    const { e, op } = setup();
    const c = await publishCampaign(e, op);
    const pub = e.repo(op).one("publications", { campaignId: c.id, accountId: SEED.igDemo })!;
    inbound(e, SEED.igDemo, pub.externalPostId, "aed.buyer", "DEMO", "dlv-13");
    inbound(e, SEED.igDemo, pub.externalPostId, "usd.buyer", "DEMO", "dlv-14");
    await e.drain(3000, ["engagement"]);
    const [o1, o2] = e.repo(op).find("opportunities");
    e.store.update("opportunities", o2.id, { currency: "USD", valueMinor: 100000 });
    const pipe = e.overview(op).kpis.pipeline;
    assert.equal(pipe.length, 2);
    assert.deepEqual(pipe.find((p) => p.currency === "AED")?.minor, o1.valueMinor);
    assert.deepEqual(pipe.find((p) => p.currency === "USD")?.minor, 100000);
  });
});

describe("security", () => {
  test("cross-tenant reads and writes behave as not found", async () => {
    const { e, op, other } = setup();
    const c = await toApproval(e, op);
    await expectErr(() => e.campaignDetail(other, c.id), "not_found");
    await expectErr(() => e.updateCampaign(other, c.id, { paused: true }), "not_found");
    await expectErr(() => e.decideApproval(other, pendingApproval(e, op, c.id).id, "approved", ""), "not_found");
    await expectErr(() => e.updateAccount(other, SEED.igDemo, { paused: true }), "not_found");
    await expectErr(() => e.createCampaign(other, { brandId: SEED.brandId, name: "Steal", objective: "Keyword X", offer: "x x x", audience: "aaa", markets: ["Dubai"], languages: ["en"], channels: [SEED.igDemo] }), "not_found");
    assert.equal(e.listCampaigns(other, {}).total, 0);
    assert.equal(e.overview(other).kpis.activeJobs, 0);
  });

  test("roles are enforced server-side", async () => {
    const { e, op, reviewer, analyst, cm } = setup();
    await expectErr(() => e.createCampaign(reviewer, {}), "forbidden");
    await expectErr(() => e.runDemo(analyst, {}), "forbidden");
    await expectErr(() => e.updateAccount(cm, SEED.igDemo, { paused: true }), "forbidden");
    const c = await toApproval(e, op);
    await expectErr(() => e.decideApproval(analyst, pendingApproval(e, op, c.id).id, "approved", ""), "forbidden");
  });

  test("model output that fails the versioned schema never reaches the next agent", async () => {
    const { e, op } = setup();
    const llm = new FixtureLLM();
    llm.brief = async () => ({ draft: { summary: "short" } as never, usage: { model: "bad", inputTokens: 0, outputTokens: 0, costMinor: 0 } });
    const e2 = createEngine({ quiet: true, store: e.store, ports: { llm } });
    const c = e2.createCampaign(op, { brandId: SEED.brandId, name: "Bad model", objective: "Keyword DEMO", offer: "x x x", audience: "SMEs", markets: ["Dubai"], languages: ["en"], channels: [SEED.igDemo], autoStart: true });
    await e2.drain(2000);
    assert.equal(e2.repo(op).count("briefs", { campaignId: c.id }), 0);
    assert.equal(e2.repo(op).count("content_versions", { campaignId: c.id }), 0);
    assert.equal(e2.repo(op).one("jobs", { campaignId: c.id })!.status, "failed");
  });

  test("live mode is refused without server permission and credentials; demo accounts stay fixtures", async () => {
    const { e, op } = setup();
    await expectErr(() => e.updateAccount(op, SEED.igLive, { mode: "live" }), "forbidden");
    await expectErr(() => e.updateAccount(op, SEED.igDemo, { mode: "dry_run" }), "validation_failed");
    const live = createEngine({ quiet: true, store: e.store, engine: { allowLive: true } });
    await expectErr(() => live.updateAccount(op, SEED.igLive, { mode: "live" }), "credentials_expired");
  });

  test("AIXO previews without side effects and executes only on confirm", async () => {
    const { e, op } = setup();
    const before = e.store.count("campaigns");
    const r = e.aixo(op, "Hey AIXO, draft next week's logistics campaign", false);
    assert.equal(r.plan.kind, "create_campaign");
    assert.equal(e.store.count("campaigns"), before);
    const done = e.aixo(op, "", true, r.plan);
    assert.equal(done.executed, true);
    assert.equal(e.store.count("campaigns"), before + 1);
  });
});
