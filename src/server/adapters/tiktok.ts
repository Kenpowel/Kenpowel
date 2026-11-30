// TikTok adapter: Content Posting API (Direct Post), status polling and video stats.
// Status: implemented, NOT verified against a live account in this build.
// Unaudited apps can only post SELF_ONLY (private); comment APIs are not
// available to standard apps, so replies are a manual handoff.
import { ProviderError } from "../../core/errors.js";
import { capabilityFor } from "../../core/providers/capabilities.js";
import type { PublishRequest, PublishResult, SocialAdapter } from "../../core/providers/ports.js";
import type { ConnectedAccount, MetricSnapshot, Publication } from "../../core/types.js";
import { json, providerFetch } from "./http.js";

const API = process.env.TIKTOK_API_BASE ?? "https://open.tiktokapis.com/v2";

interface TtEnvelope<T> { data: T; error: { code: string; message: string; log_id?: string } }

function check<T>(b: TtEnvelope<T>): T {
  if (b.error && b.error.code !== "ok") {
    const retry = ["rate_limit_exceeded", "internal_error"].includes(b.error.code);
    throw new ProviderError(`TikTok: ${b.error.message} (${b.error.code})`, retry);
  }
  return b.data;
}

export class TikTokAdapter implements SocialAdapter {
  readonly platform = "tiktok" as const;
  constructor(private token: (a: ConnectedAccount) => string, private readMedia: (url: string) => Uint8Array, private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}

  capabilities(account: ConnectedAccount) {
    const c = capabilityFor("tiktok");
    return { ...c, notes: `${c.notes} Account mode: ${account.mode}.` };
  }

  private h(a: ConnectedAccount) {
    return { authorization: `Bearer ${this.token(a)}`, "content-type": "application/json; charset=UTF-8" };
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const { account } = req;
    if (!req.videoUrl) throw new ProviderError("No rendered video to publish", false);
    // 1. Creator info decides which privacy levels this creator (and an unaudited app) may use.
    const info = check(await json<TtEnvelope<{ privacy_level_options: string[]; max_video_post_duration_sec: number }>>(await providerFetch(`${API}/post/publish/creator_info/query/`, { method: "POST", headers: this.h(account) })));
    const privacy = info.privacy_level_options.includes("PUBLIC_TO_EVERYONE") ? "PUBLIC_TO_EVERYONE" : info.privacy_level_options[0] ?? "SELF_ONLY";
    // 2. Init a FILE_UPLOAD post (works without a verified pull domain) and upload in one chunk.
    const bytes = this.readMedia(req.videoUrl);
    const init = check(await json<TtEnvelope<{ publish_id: string; upload_url: string }>>(await providerFetch(`${API}/post/publish/video/init/`, {
      method: "POST",
      headers: this.h(account),
      body: JSON.stringify({
        post_info: { title: req.caption.slice(0, 2200), privacy_level: privacy, disable_comment: false, disable_duet: false, disable_stitch: false, is_aigc: true },
        source_info: { source: "FILE_UPLOAD", video_size: bytes.length, chunk_size: bytes.length, total_chunk_count: 1 },
      }),
    })));
    const put = await providerFetch(init.upload_url, { method: "PUT", headers: { "content-type": "video/mp4", "content-range": `bytes 0-${bytes.length - 1}/${bytes.length}` }, body: Buffer.from(bytes), timeoutMs: 300_000, ambiguousOnTimeout: true });
    if (!put.ok) throw new ProviderError(`TikTok upload failed (${put.status})`, put.status >= 500);
    // 3. Poll until TikTok finishes processing.
    for (let i = 0; i < 40; i++) {
      const st = check(await json<TtEnvelope<{ status: string; fail_reason?: string; publicaly_available_post_id?: string[] }>>(await providerFetch(`${API}/post/publish/status/fetch/`, { method: "POST", headers: this.h(account), body: JSON.stringify({ publish_id: init.publish_id }) })));
      if (st.status === "PUBLISH_COMPLETE") {
        const id = st.publicaly_available_post_id?.[0] ?? init.publish_id;
        return { externalPostId: id, url: privacy === "PUBLIC_TO_EVERYONE" ? `https://www.tiktok.com/@${account.handle}/video/${id}` : `tiktok://private/${init.publish_id}`, publishedAt: new Date().toISOString() };
      }
      if (st.status === "FAILED") throw new ProviderError(`TikTok rejected the post: ${st.fail_reason ?? "unknown"}`, false);
      await this.sleep(3000);
    }
    throw new ProviderError("TikTok is still processing; reconcile later", true);
  }

  /** Reconcile by matching the caption among the creator's most recent videos. */
  async findByIdempotencyKey(account: ConnectedAccount, _key: string, caption?: string | null): Promise<PublishResult | null> {
    const list = check(await json<TtEnvelope<{ videos: { id: string; title: string; share_url: string; create_time: number }[] }>>(await providerFetch(`${API}/video/list/?fields=id,title,share_url,create_time`, { method: "POST", headers: this.h(account), body: JSON.stringify({ max_count: 10 }) })));
    const hit = caption ? list.videos.find((v) => v.title === caption.slice(0, 2200)) : undefined;
    return hit ? { externalPostId: hit.id, url: hit.share_url, publishedAt: new Date(hit.create_time * 1000).toISOString() } : null;
  }

  async reply(): Promise<{ externalId: string }> {
    throw new ProviderError("TikTok comment replies are not available to this app; reply in the TikTok app (manual handoff)", false);
  }

  async metrics({ account, publication }: { account: ConnectedAccount; publication: Publication }): Promise<Pick<MetricSnapshot, "metrics" | "missing">> {
    const q = check(await json<TtEnvelope<{ videos: { view_count?: number; like_count?: number; comment_count?: number; share_count?: number }[] }>>(await providerFetch(`${API}/video/query/?fields=id,view_count,like_count,comment_count,share_count`, { method: "POST", headers: this.h(account), body: JSON.stringify({ filters: { video_ids: [publication.externalPostId] } }) })));
    const v = q.videos[0] ?? {};
    return {
      metrics: { impressions: null, reach: null, views: v.view_count ?? null, likes: v.like_count ?? null, comments: v.comment_count ?? null, shares: v.share_count ?? null, saves: null, linkClicks: null, avgWatchPct: null },
      missing: [
        { metric: "impressions", reason: "Not returned by video.query" },
        { metric: "reach", reason: "Not returned by video.query" },
        { metric: "saves", reason: "Not returned by video.query" },
        { metric: "linkClicks", reason: "No link clicks on TikTok videos" },
        { metric: "avgWatchPct", reason: "Retention is not exposed to Content Posting API apps" },
      ],
    };
  }
}
