// X (Twitter) adapter: API v2 chunked media upload, posts, replies, inbound DMs and public metrics.
// Status: implemented, NOT verified against a live account in this build.
// Access and pricing depend on the X API tier; re-check endpoints before going live.
import { ProviderError } from "../../core/errors.js";
import { capabilityFor } from "../../core/providers/capabilities.js";
import type { PublishRequest, PublishResult, SocialAdapter } from "../../core/providers/ports.js";
import type { ConnectedAccount, MetricSnapshot, Publication } from "../../core/types.js";
import { json, providerFetch } from "./http.js";

const API = process.env.X_API_BASE ?? "https://api.x.com/2";
const CHUNK = 4 * 1024 * 1024;

interface XErr { errors?: { message: string; title?: string }[]; title?: string; detail?: string }

function check<T extends XErr>(b: T, what: string): T {
  if (b.errors?.length || (b.title && b.detail)) throw new ProviderError(`X ${what}: ${b.errors?.[0]?.message ?? b.detail}`, false);
  return b;
}

export class XAdapter implements SocialAdapter {
  readonly platform = "x" as const;
  constructor(private token: (a: ConnectedAccount) => string, private readMedia: (url: string) => Uint8Array, private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}

  capabilities(account: ConnectedAccount) {
    const c = capabilityFor("x");
    return { ...c, notes: `${c.notes} Account mode: ${account.mode}.` };
  }

  private auth(a: ConnectedAccount) {
    return { authorization: `Bearer ${this.token(a)}` };
  }

  private async upload(account: ConnectedAccount, bytes: Uint8Array): Promise<string> {
    const init = check(await json<XErr & { data: { id: string } }>(await providerFetch(`${API}/media/upload/initialize`, {
      method: "POST", headers: { ...this.auth(account), "content-type": "application/json" },
      body: JSON.stringify({ media_type: "video/mp4", total_bytes: bytes.length, media_category: "tweet_video" }),
    })), "media init");
    const id = init.data.id;
    for (let i = 0, seg = 0; i < bytes.length; i += CHUNK, seg++) {
      const form = new FormData();
      form.append("segment_index", String(seg));
      form.append("media", new Blob([Buffer.from(bytes.subarray(i, i + CHUNK))], { type: "video/mp4" }));
      const r = await providerFetch(`${API}/media/upload/${id}/append`, { method: "POST", headers: this.auth(account), body: form, timeoutMs: 120_000 });
      if (!r.ok) throw new ProviderError(`X media append failed (${r.status})`, r.status >= 500);
    }
    let fin = check(await json<XErr & { data: { processing_info?: { state: string; check_after_secs?: number } } }>(await providerFetch(`${API}/media/upload/${id}/finalize`, { method: "POST", headers: this.auth(account) })), "media finalize");
    for (let i = 0; i < 30 && fin.data.processing_info && fin.data.processing_info.state !== "succeeded"; i++) {
      if (fin.data.processing_info.state === "failed") throw new ProviderError("X could not process the video", false);
      await this.sleep((fin.data.processing_info.check_after_secs ?? 2) * 1000);
      fin = check(await json(await providerFetch(`${API}/media/upload?command=STATUS&media_id=${id}`, { headers: this.auth(account) })), "media status");
    }
    return id;
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const { account } = req;
    const mediaIds = req.videoUrl ? [await this.upload(account, this.readMedia(req.videoUrl))] : [];
    const res = check(await json<XErr & { data: { id: string; text: string } }>(await providerFetch(`${API}/tweets`, {
      method: "POST", headers: { ...this.auth(account), "content-type": "application/json" },
      body: JSON.stringify({ text: req.caption, ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}) }),
      ambiguousOnTimeout: true,
    })), "post");
    return { externalPostId: res.data.id, url: `https://x.com/${account.handle}/status/${res.data.id}`, publishedAt: new Date().toISOString() };
  }

  /** No idempotency keys on X: reconcile by matching the text among the account's latest posts. */
  async findByIdempotencyKey(account: ConnectedAccount, _key: string, caption?: string | null): Promise<PublishResult | null> {
    const userId = account.config?.userId ?? account.externalId;
    const r = check(await json<XErr & { data?: { id: string; text: string; created_at: string }[] }>(await providerFetch(`${API}/users/${userId}/tweets?max_results=10&tweet.fields=created_at`, { headers: this.auth(account) })), "timeline");
    const norm = (t: string) => t.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim(); // X rewrites links to t.co
    const hit = caption ? r.data?.find((t) => norm(t.text) === norm(caption)) : undefined;
    return hit ? { externalPostId: hit.id, url: `https://x.com/${account.handle}/status/${hit.id}`, publishedAt: hit.created_at } : null;
  }

  async reply(input: Parameters<SocialAdapter["reply"]>[0]) {
    const { account } = input;
    if (input.channel === "dm") {
      const r = check(await json<XErr & { data: { dm_event_id: string } }>(await providerFetch(`${API}/dm_conversations/with/${input.targetExternalId}/messages`, { method: "POST", headers: { ...this.auth(account), "content-type": "application/json" }, body: JSON.stringify({ text: input.text }) })), "DM");
      return { externalId: r.data.dm_event_id };
    }
    const r = check(await json<XErr & { data: { id: string } }>(await providerFetch(`${API}/tweets`, { method: "POST", headers: { ...this.auth(account), "content-type": "application/json" }, body: JSON.stringify({ text: input.text.slice(0, 280), reply: { in_reply_to_tweet_id: input.targetExternalId } }) })), "reply");
    return { externalId: r.data.id };
  }

  async metrics({ account, publication }: { account: ConnectedAccount; publication: Publication }): Promise<Pick<MetricSnapshot, "metrics" | "missing">> {
    const r = check(await json<XErr & { data: { public_metrics: { impression_count?: number; like_count: number; reply_count: number; retweet_count: number; quote_count: number; bookmark_count?: number } } }>(await providerFetch(`${API}/tweets/${publication.externalPostId}?tweet.fields=public_metrics`, { headers: this.auth(account) })), "metrics");
    const m = r.data.public_metrics;
    return {
      metrics: { impressions: m.impression_count ?? null, reach: null, views: m.impression_count ?? null, likes: m.like_count, comments: m.reply_count, shares: m.retweet_count + m.quote_count, saves: m.bookmark_count ?? null, linkClicks: null, avgWatchPct: null },
      missing: [
        { metric: "reach", reason: "X reports impressions, not unique reach" },
        { metric: "linkClicks", reason: "Requires non-public metrics on an eligible tier; measured through UTM instead" },
        { metric: "avgWatchPct", reason: "Video retention is not exposed in public metrics" },
        ...(m.bookmark_count === undefined ? [{ metric: "saves", reason: "Bookmarks not returned for this access level" }] : []),
      ],
    };
  }
}
