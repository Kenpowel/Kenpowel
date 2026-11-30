// Instagram (professional accounts) adapter: Reels publishing via the
// content-publishing container flow, comment replies, private replies and
// inbound-window DMs, and media insights.
// Status: implemented, NOT verified against a live account in this build.
// Re-check endpoint versions, metric names, scopes and limits in Meta's docs
// before switching an account from dry run to live.
import { createHmac, timingSafeEqual } from "node:crypto";
import { CredentialsExpiredError, ProviderError, RateLimitError } from "../../core/errors.js";
import type { NormalizedWebhook } from "../../core/engagement.js";
import { capabilityFor } from "../../core/providers/capabilities.js";
import type { PublishRequest, PublishResult, SocialAdapter } from "../../core/providers/ports.js";
import type { ConnectedAccount, MetricSnapshot, Publication } from "../../core/types.js";
import { json, providerFetch } from "./http.js";

const GRAPH = process.env.INSTAGRAM_GRAPH_BASE ?? "https://graph.instagram.com/v23.0";

interface GraphError { error?: { message: string; code: number; error_subcode?: number } }

function check<T extends GraphError>(body: T): T {
  if (body.error) {
    const { code, message } = body.error;
    if (code === 190) throw new CredentialsExpiredError();
    if ([4, 17, 32, 613].includes(code)) throw new RateLimitError(60_000, `Instagram rate limit: ${message}`);
    throw new ProviderError(`Instagram: ${message} (code ${code})`, code === 1 || code === 2);
  }
  return body;
}

export class InstagramAdapter implements SocialAdapter {
  readonly platform = "instagram" as const;
  constructor(private token: (a: ConnectedAccount) => string, private publicUrl: (path: string) => string) {}

  capabilities(account: ConnectedAccount) {
    const c = capabilityFor("instagram");
    return { ...c, notes: `${c.notes} Account mode: ${account.mode}.` };
  }

  private q(account: ConnectedAccount, params: Record<string, string>) {
    return new URLSearchParams({ ...params, access_token: this.token(account) }).toString();
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const { account } = req;
    if (!req.videoUrl) throw new ProviderError("No rendered video to publish", false);
    const videoUrl = this.publicUrl(req.videoUrl);
    if (!videoUrl.startsWith("https://")) throw new ProviderError("Instagram fetches media from a public HTTPS URL. Set PULSE7_PUBLIC_URL to an https origin or use S3 storage.", false);
    const create = check(await json<GraphError & { id: string }>(await providerFetch(`${GRAPH}/${account.externalId}/media`, { method: "POST", body: new URLSearchParams({ media_type: "REELS", video_url: videoUrl, caption: req.caption.slice(0, 2200), share_to_feed: "true", access_token: this.token(account) }) })));
    for (let i = 0; i < 30; i++) {
      const st = check(await json<GraphError & { status_code: string }>(await providerFetch(`${GRAPH}/${create.id}?${this.q(account, { fields: "status_code" })}`)));
      if (st.status_code === "FINISHED") break;
      if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new ProviderError(`Instagram container ${st.status_code}`, false);
      await new Promise((r) => setTimeout(r, 5000));
    }
    const pub = check(await json<GraphError & { id: string }>(await providerFetch(`${GRAPH}/${account.externalId}/media_publish`, { method: "POST", body: new URLSearchParams({ creation_id: create.id, access_token: this.token(account) }), ambiguousOnTimeout: true, timeoutMs: 60_000 })));
    const media = check(await json<GraphError & { permalink: string; timestamp: string }>(await providerFetch(`${GRAPH}/${pub.id}?${this.q(account, { fields: "permalink,timestamp" })}`)));
    return { externalPostId: pub.id, url: media.permalink, publishedAt: media.timestamp ?? new Date().toISOString() };
  }

  /** Instagram has no idempotency keys: reconcile by matching the exact caption among recent media. */
  async findByIdempotencyKey(account: ConnectedAccount, _key: string, caption?: string | null): Promise<PublishResult | null> {
    const list = check(await json<GraphError & { data: { id: string; caption?: string; permalink: string; timestamp: string }[] }>(await providerFetch(`${GRAPH}/${account.externalId}/media?${this.q(account, { fields: "id,caption,permalink,timestamp", limit: "10" })}`)));
    const hit = caption ? list.data.find((m) => m.caption === caption.slice(0, 2200)) : undefined;
    return hit ? { externalPostId: hit.id, url: hit.permalink, publishedAt: hit.timestamp } : null;
  }

  async reply(input: Parameters<SocialAdapter["reply"]>[0]) {
    const { account } = input;
    if (input.channel === "public_reply") {
      const r = check(await json<GraphError & { id: string }>(await providerFetch(`${GRAPH}/${input.targetExternalId}/replies`, { method: "POST", body: new URLSearchParams({ message: input.text, access_token: this.token(account) }) })));
      return { externalId: r.id };
    }
    // private_reply targets the comment; dm targets the user who messaged us (inside the messaging window only).
    const recipient = input.channel === "private_reply" ? { comment_id: input.targetExternalId } : { id: input.targetExternalId };
    const r = check(await json<GraphError & { message_id: string }>(await providerFetch(`${GRAPH}/${account.externalId}/messages`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${this.token(account)}` }, body: JSON.stringify({ recipient, message: { text: input.text } }) })));
    return { externalId: r.message_id };
  }

  async metrics({ account, publication }: { account: ConnectedAccount; publication: Publication }): Promise<Pick<MetricSnapshot, "metrics" | "missing">> {
    const names = ["views", "reach", "likes", "comments", "shares", "saved"];
    const body = check(await json<GraphError & { data: { name: string; values: { value: number }[] }[] }>(await providerFetch(`${GRAPH}/${publication.externalPostId}/insights?${this.q(account, { metric: names.join(",") })}`)));
    const get = (n: string) => body.data.find((d) => d.name === n)?.values?.[0]?.value ?? null;
    const missing = names.filter((n) => get(n) === null).map((metric) => ({ metric, reason: "Not returned by Instagram insights for this media" }));
    missing.push({ metric: "avgWatchPct", reason: "Instagram exposes average watch time, not watch percentage or a retention curve" });
    missing.push({ metric: "linkClicks", reason: "Reels have no link clicks; measured through UTM landing-page analytics" });
    return { metrics: { impressions: null, reach: get("reach"), views: get("views"), likes: get("likes"), comments: get("comments"), shares: get("shares"), saves: get("saved"), linkClicks: null, avgWatchPct: null }, missing: [{ metric: "impressions", reason: "Deprecated by Instagram in favor of views" }, ...missing] };
  }
}

export function verifyMetaSignature(appSecret: string, rawBody: string, header: string | null): boolean {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"));
  const got = Buffer.from(header.slice(7));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** Convert a Meta webhook (comments + messaging) into Pulse7's normalized inbound format. */
export function normalizeInstagramWebhook(rawBody: string, deliveryId: string): NormalizedWebhook[] {
  const body = JSON.parse(rawBody) as { entry?: { id: string; time: number; changes?: { field: string; value: { id: string; text: string; from?: { id: string; username: string }; media?: { id: string } } }[]; messaging?: { sender: { id: string }; message?: { mid: string; text?: string; is_echo?: boolean }; timestamp: number }[] }[] };
  return (body.entry ?? []).map((e, i) => ({
    deliveryId: `${deliveryId}:${i}`,
    accountExternalId: e.id,
    platform: "instagram" as const,
    events: [
      ...(e.changes ?? []).filter((c) => c.field === "comments" && c.value.from).map((c) => ({ type: "comment" as const, externalId: c.value.id, postExternalId: c.value.media?.id ?? null, from: { id: c.value.from!.id, handle: c.value.from!.username }, text: c.value.text ?? "", timestamp: new Date(e.time * 1000).toISOString() })),
      ...(e.messaging ?? []).filter((m) => m.message && !m.message.is_echo).map((m) => ({ type: "dm" as const, externalId: m.message!.mid, postExternalId: null, from: { id: m.sender.id, handle: m.sender.id }, text: m.message!.text ?? "", timestamp: new Date(m.timestamp).toISOString() })),
    ],
  }));
}
