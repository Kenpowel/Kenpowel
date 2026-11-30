// Six-platform coverage: formatting rules, demo publishing, manual handoff, and
// each live adapter's request flow against a mocked provider (no network).
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { signWebhook, simulateInboundPayload } from "../src/core/engagement.js";
import { AmbiguousTimeoutError, CredentialsExpiredError, ProviderError, RateLimitError } from "../src/core/errors.js";
import { formatPost, platformLength } from "../src/core/formatting.js";
import { capabilityFor } from "../src/core/providers/capabilities.js";
import type { PublishRequest } from "../src/core/providers/ports.js";
import { FIXTURE_WEBHOOK_SECRET, createEngine } from "../src/core/runtime.js";
import { DEMO_ACCOUNT_IDS, SEED, seed, upgradeSeed } from "../src/core/seed.js";
import { MemoryStore } from "../src/core/store.js";
import type { ChannelCopy, ConnectedAccount, Platform, Publication } from "../src/core/types.js";
import { LinkedInAdapter } from "../src/server/adapters/linkedin.js";
import { PinterestAdapter } from "../src/server/adapters/pinterest.js";
import { TikTokAdapter } from "../src/server/adapters/tiktok.js";
import { XAdapter } from "../src/server/adapters/x.js";

const TARGETS: Platform[] = ["instagram", "youtube", "tiktok", "x", "linkedin", "pinterest"];

const copy = (platform: Platform, en: string): ChannelCopy => ({
  accountId: "a", platform, caption: { en, ar: "توصيل في نفس اليوم مع تتبّع مباشر لكل شحنة في الإمارات." }, title: "Three shipping mistakes", hashtags: ["#a", "#b", "#c", "#d", "#e", "#f"], cta: "Comment DEMO",
  link: "https://dune-dock.example.com/walkthrough?utm_source=x&utm_medium=social&utm_campaign=a-very-long-campaign-slug-for-testing&utm_content=publ_123456",
});

describe("platform formatting", () => {
  test("X posts fit 280 characters with links counted as 23", () => {
    const long = "Three shipping mistakes are costing UAE small businesses a full day on every order. ".repeat(5);
    const f = formatPost("x", copy("x", long), { languages: ["en", "ar"] }, ["Created with AI assistance."]);
    assert.ok(f.length <= 280, `length ${f.length}`);
    assert.equal(f.issues.length, 0);
    assert.ok(f.text.includes("utm_campaign="), "link kept");
    assert.ok(!/[؀-ۿ]/.test(f.text), "no bilingual body on X");
    assert.equal(platformLength("x", "hi https://example.com/very/long/path"), 3 + 23);
  });

  test("Pinterest keeps the link out of the description and caps it at 500", () => {
    const f = formatPost("pinterest", copy("pinterest", "x ".repeat(400)), { languages: ["en", "ar"] }, []);
    assert.ok(f.length <= 500);
    assert.ok(!f.text.includes("https://"));
    assert.equal(f.link.startsWith("https://"), true);
    assert.ok(f.title && f.title.length <= 100);
  });

  test("LinkedIn and Instagram carry English and Arabic; hashtag caps apply", () => {
    const li = formatPost("linkedin", copy("linkedin", "Practical post."), { languages: ["en", "ar"] }, []);
    assert.ok(/[؀-ۿ]/.test(li.text));
    assert.equal((li.text.match(/#\w/g) ?? []).length, 5);
    const en = formatPost("instagram", copy("instagram", "Post."), { languages: ["en"] }, []);
    assert.ok(!/[؀-ۿ]/.test(en.text), "Arabic only when the campaign includes it");
  });

  test("capability matrix covers the six target platforms", () => {
    for (const p of TARGETS) assert.equal(capabilityFor(p).status, "implemented_unverified", p);
    assert.equal(capabilityFor("tiktok").commentReply, false);
    assert.equal(capabilityFor("pinterest").commentReply, false);
    assert.equal(capabilityFor("x").dmReply, "inbound_window");
    assert.equal(capabilityFor("linkedin").dmReply, "none");
  });
});

describe("six-platform demo", () => {
  test("Run Demo publishes once to every platform with platform-specific metrics gaps", async () => {
    const e = createEngine({ quiet: true });
    seed(e.store);
    const op = e.ctxForUser(SEED.users.operator);
    const { campaign } = e.runDemo(op, {});
    await e.drain(20_000);
    const pubs = e.repo(op).find("publications", { campaignId: campaign.id });
    assert.deepEqual(pubs.map((p) => p.platform).sort(), [...TARGETS].sort());
    assert.ok(pubs.every((p) => p.status === "published"));
    assert.equal(new Set(pubs.map((p) => p.externalPostId)).size, 6);
    const content = e.repo(op).find("content_versions", { campaignId: campaign.id })[0];
    assert.equal(content.checks.filter((c) => c.kind === "format").length, 6);
    assert.ok(content.checks.filter((c) => c.kind === "format").every((c) => c.status === "pass"));
    const snaps = e.repo(op).find("metric_snapshots", { campaignId: campaign.id });
    assert.equal(snaps.length, 6);
    const pin = snaps.find((s) => s.platform === "pinterest")!;
    assert.equal(pin.metrics.comments, null);
    assert.ok(pin.missing.some((m) => m.metric === "comments"));
    assert.ok(e.demoStatus(op).steps.every((s) => s.done));
  });

  test("TikTok comments go to a person (no reply API) and still create the lead", async () => {
    const e = createEngine({ quiet: true });
    seed(e.store);
    const op = e.ctxForUser(SEED.users.operator);
    const { campaign } = e.runDemo(op, {});
    await e.drain(20_000);
    const tt = e.repo(op).one("publications", { campaignId: campaign.id, platform: "tiktok" })!;
    const acc = e.store.get("connected_accounts", SEED.ttDemo)!;
    const body = JSON.stringify(simulateInboundPayload(acc, tt.externalPostId, "comment", "tt.viewer", "DEMO pls", "tt-dlv-1"));
    e.ingestWebhook("tiktok", body, signWebhook(FIXTURE_WEBHOOK_SECRET, body));
    await e.drain(5000, ["engagement"]);
    const conv = e.repo(op).one("conversations", { participantHandle: "tt.viewer" })!;
    assert.equal(conv.status, "escalated");
    assert.ok(conv.leadId);
    assert.equal(e.repo(op).count("messages", { conversationId: conv.id, direction: "outbound" }), 0);
    assert.ok(e.repo(op).find("audit_events", { entityId: conv.id }).some((a) => a.action === "conversation.manual_handoff"));
  });

  test("existing workspaces gain the new platform accounts on upgrade", () => {
    const store = new MemoryStore();
    seed(store);
    for (const id of [SEED.ttDemo, SEED.xDemo, SEED.liDemo, SEED.pinDemo]) {
      // simulate a workspace seeded before these platforms existed
      const rows = (store as unknown as { data: Map<string, Map<string, unknown>> }).data.get("connected_accounts")!;
      rows.delete(id);
    }
    assert.equal(upgradeSeed(store), 4);
    assert.equal(upgradeSeed(store), 0);
    assert.ok(DEMO_ACCOUNT_IDS.every((id) => store.get("connected_accounts", id)));
  });
});

// ------------------------------------------------------------------ adapter flows (mocked provider)
type Route = { match: RegExp; method?: string; reply: (url: string, init: RequestInit) => Response | Promise<Response> };
const realFetch = globalThis.fetch;
let calls: { method: string; url: string; body?: unknown }[] = [];
function mockFetch(routes: Route[]) {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    calls.push({ method, url, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
    const r = routes.find((x) => x.match.test(url) && (!x.method || x.method === method));
    if (!r) return new Response(JSON.stringify({ error: `unmocked ${method} ${url}` }), { status: 404 });
    return r.reply(url, init);
  }) as typeof fetch;
}
afterEach(() => {
  globalThis.fetch = realFetch;
});
const J = (b: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...headers } });

const account = (platform: Platform, config: Record<string, string> = {}): ConnectedAccount => ({
  id: `acct_${platform}`, workspaceId: "ws", createdAt: "", updatedAt: "", brandId: "b", platform, handle: "dunedock", externalId: platform === "x" ? "12345" : `ext_${platform}`, mode: "live", status: "connected", paused: false,
  tokenCiphertext: "x", tokenExpiresAt: null, scopes: [], fixtureBehavior: "ok", demo: false, config,
});
const req = (a: ConnectedAccount): PublishRequest => ({
  account: a, publication: { id: "pub1" } as Publication, content: {} as never, caption: "Three shipping mistakes. Comment DEMO.", title: "Three shipping mistakes", link: "https://dune-dock.example.com/w?utm_campaign=c",
  videoUrl: "/media/c/v1/short.mp4", thumbnailUrl: null, idempotencyKey: "pub:c:v:a",
});
const token = () => "tok";
const media = () => new Uint8Array(1024);
const noSleep = async () => {};

describe("live adapters (mocked provider APIs)", () => {
  test("TikTok: creator info → init FILE_UPLOAD → upload → status → public URL", async () => {
    mockFetch([
      { match: /creator_info\/query/, reply: () => J({ data: { privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], max_video_post_duration_sec: 600 }, error: { code: "ok", message: "" } }) },
      { match: /video\/init/, reply: () => J({ data: { publish_id: "p_1", upload_url: "https://upload.tiktok.test/u/1" }, error: { code: "ok", message: "" } }) },
      { match: /upload\.tiktok\.test/, method: "PUT", reply: () => new Response(null, { status: 201 }) },
      { match: /status\/fetch/, reply: () => J({ data: { status: "PUBLISH_COMPLETE", publicaly_available_post_id: ["7300000000000000001"] }, error: { code: "ok", message: "" } }) },
    ]);
    const r = await new TikTokAdapter(token, media, noSleep).publish(req(account("tiktok")));
    assert.equal(r.externalPostId, "7300000000000000001");
    assert.match(r.url, /tiktok\.com\/@dunedock\/video\/7300000000000000001/);
    const init = calls.find((c) => /video\/init/.test(c.url))!.body as { post_info: { privacy_level: string; is_aigc: boolean }; source_info: { source: string; video_size: number } };
    assert.equal(init.post_info.privacy_level, "PUBLIC_TO_EVERYONE");
    assert.equal(init.post_info.is_aigc, true, "AI-generated content is labeled");
    assert.equal(init.source_info.source, "FILE_UPLOAD");
    assert.equal(init.source_info.video_size, 1024);
    await assert.rejects(new TikTokAdapter(token, media, noSleep).reply(), ProviderError);
  });

  test("TikTok: unaudited apps fall back to SELF_ONLY", async () => {
    mockFetch([
      { match: /creator_info/, reply: () => J({ data: { privacy_level_options: ["SELF_ONLY"] }, error: { code: "ok", message: "" } }) },
      { match: /video\/init/, reply: () => J({ data: { publish_id: "p_2", upload_url: "https://upload.tiktok.test/u/2" }, error: { code: "ok", message: "" } }) },
      { match: /upload\.tiktok\.test/, reply: () => new Response(null, { status: 201 }) },
      { match: /status\/fetch/, reply: () => J({ data: { status: "PUBLISH_COMPLETE" }, error: { code: "ok", message: "" } }) },
    ]);
    const r = await new TikTokAdapter(token, media, noSleep).publish(req(account("tiktok")));
    assert.match(r.url, /^tiktok:\/\/private\//);
  });

  test("X: chunked upload → finalize → post with media; 429 and 401 map to queue errors; timeout is ambiguous", async () => {
    mockFetch([
      { match: /media\/upload\/initialize/, reply: () => J({ data: { id: "m_1" } }) },
      { match: /media\/upload\/m_1\/append/, reply: () => new Response(null, { status: 204 }) },
      { match: /media\/upload\/m_1\/finalize/, reply: () => J({ data: { processing_info: { state: "succeeded" } } }) },
      { match: /\/2\/tweets$/, method: "POST", reply: () => J({ data: { id: "1800000000000000001", text: "ok" } }, 201) },
    ]);
    const r = await new XAdapter(token, media, noSleep).publish(req(account("x")));
    assert.equal(r.url, "https://x.com/dunedock/status/1800000000000000001");
    const post = calls.find((c) => /\/2\/tweets$/.test(c.url))!.body as { text: string; media: { media_ids: string[] } };
    assert.deepEqual(post.media.media_ids, ["m_1"]);

    mockFetch([{ match: /initialize/, reply: () => J({}, 429, { "retry-after": "7" }) }]);
    const rl = await new XAdapter(token, media, noSleep).publish(req(account("x"))).catch((e) => e);
    assert.ok(rl instanceof RateLimitError);
    assert.equal(rl.retryAfterMs, 7000);

    mockFetch([{ match: /initialize/, reply: () => J({}, 401) }]);
    assert.ok((await new XAdapter(token, media, noSleep).publish(req(account("x"))).catch((e) => e)) instanceof CredentialsExpiredError);

    mockFetch([{ match: /\/2\/tweets$/, reply: () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); } }]);
    const amb = await new XAdapter(token, media, noSleep).publish({ ...req(account("x")), videoUrl: null }).catch((e) => e);
    assert.ok(amb instanceof AmbiguousTimeoutError, "post write timing out must be reconciled, not blindly retried");
  });

  test("X: reconciliation ignores t.co link rewriting", async () => {
    mockFetch([{ match: /users\/12345\/tweets/, reply: () => J({ data: [{ id: "18", text: "Three shipping mistakes. https://t.co/abc Comment DEMO.", created_at: "2026-11-30T00:00:00Z" }] }) }]);
    const hit = await new XAdapter(token, media, noSleep).findByIdempotencyKey(account("x"), "k", "Three shipping mistakes. https://dune-dock.example.com/w Comment DEMO.");
    assert.equal(hit?.externalPostId, "18");
  });

  test("LinkedIn: initialize → part upload → finalize → post as the organization", async () => {
    mockFetch([
      { match: /videos\?action=initializeUpload/, reply: () => J({ value: { video: "urn:li:video:C1", uploadToken: "", uploadInstructions: [{ uploadUrl: "https://upload.linkedin.test/p1", firstByte: 0, lastByte: 1023 }] } }) },
      { match: /upload\.linkedin\.test/, method: "PUT", reply: () => new Response(null, { status: 200, headers: { etag: "etag-1" } }) },
      { match: /videos\?action=finalizeUpload/, reply: () => new Response(null, { status: 200 }) },
      { match: /\/videos\/urn/, reply: () => J({ status: "AVAILABLE" }) },
      { match: /\/rest\/posts$/, method: "POST", reply: () => new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:7000" } }) },
    ]);
    const a = account("linkedin", { organizationUrn: "urn:li:organization:99" });
    const r = await new LinkedInAdapter(token, media, noSleep).publish(req(a));
    assert.equal(r.externalPostId, "urn:li:share:7000");
    const fin = calls.find((c) => /finalizeUpload/.test(c.url))!.body as { finalizeUploadRequest: { uploadedPartIds: string[] } };
    assert.deepEqual(fin.finalizeUploadRequest.uploadedPartIds, ["etag-1"]);
    const post = calls.find((c) => /\/rest\/posts$/.test(c.url))!.body as { author: string; content: { media: { id: string } }; lifecycleState: string };
    assert.equal(post.author, "urn:li:organization:99");
    assert.equal(post.content.media.id, "urn:li:video:C1");
    assert.equal(post.lifecycleState, "PUBLISHED");
    await assert.rejects(new LinkedInAdapter(token, media, noSleep).publish(req(account("linkedin"))), /organization URN/);
  });

  test("Pinterest: register media → signed upload → poll → Pin with UTM link on the chosen board", async () => {
    mockFetch([
      { match: /\/v5\/media$/, method: "POST", reply: () => J({ media_id: "md_1", upload_url: "https://upload.pinterest.test/", upload_parameters: { key: "k", policy: "p" } }) },
      { match: /upload\.pinterest\.test/, method: "POST", reply: () => new Response(null, { status: 204 }) },
      { match: /\/v5\/media\/md_1$/, reply: () => J({ status: "succeeded" }) },
      { match: /\/v5\/pins$/, method: "POST", reply: () => J({ id: "pin_42", created_at: "2026-11-30T00:00:00Z" }, 201) },
    ]);
    const r = await new PinterestAdapter(token, media, noSleep).publish(req(account("pinterest", { boardId: "board_7" })));
    assert.equal(r.url, "https://www.pinterest.com/pin/pin_42/");
    const pin = calls.find((c) => /\/v5\/pins$/.test(c.url))!.body as { board_id: string; link: string; media_source: { source_type: string; media_id: string } };
    assert.equal(pin.board_id, "board_7");
    assert.match(pin.link, /utm_campaign=c/);
    assert.deepEqual([pin.media_source.source_type, pin.media_source.media_id], ["video_id", "md_1"]);
    await assert.rejects(new PinterestAdapter(token, media, noSleep).publish(req(account("pinterest"))), /board/);
  });
});
