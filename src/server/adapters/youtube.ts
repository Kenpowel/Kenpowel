// YouTube adapter: Shorts upload via the Data API resumable upload, comment
// replies, statistics and retention via the Analytics API.
// Status: implemented, NOT verified against a live channel in this build.
// Uploads from an unaudited Google Cloud project are locked to private.
import { ProviderError } from "../../core/errors.js";
import { capabilityFor } from "../../core/providers/capabilities.js";
import type { PublishRequest, PublishResult, SocialAdapter } from "../../core/providers/ports.js";
import type { ConnectedAccount, MetricSnapshot, Publication } from "../../core/types.js";
import { json, providerFetch } from "./http.js";

const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";
const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";

export class YouTubeAdapter implements SocialAdapter {
  readonly platform = "youtube" as const;
  constructor(private token: (a: ConnectedAccount) => string, private readMedia: (url: string) => Uint8Array) {}

  capabilities(account: ConnectedAccount) {
    const c = capabilityFor("youtube");
    return { ...c, notes: `${c.notes} Account mode: ${account.mode}.` };
  }

  private auth(account: ConnectedAccount) {
    return { authorization: `Bearer ${this.token(account)}` };
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    if (!req.videoUrl) throw new ProviderError("No rendered video to publish", false);
    const bytes = this.readMedia(req.videoUrl);
    const meta = {
      snippet: { title: (req.title ?? req.caption.split("\n")[0]).slice(0, 100), description: req.caption.slice(0, 5000), categoryId: "22" },
      status: { privacyStatus: "public", selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
    };
    const init = await providerFetch(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
      method: "POST",
      headers: { ...this.auth(req.account), "content-type": "application/json; charset=UTF-8", "x-upload-content-type": "video/mp4", "x-upload-content-length": String(bytes.length) },
      body: JSON.stringify(meta),
    });
    if (!init.ok) throw new ProviderError(`YouTube upload init failed (${init.status})`, false);
    const location = init.headers.get("location");
    if (!location) throw new ProviderError("YouTube did not return an upload session", true);
    const put = await providerFetch(location, { method: "PUT", headers: { "content-type": "video/mp4" }, body: Buffer.from(bytes), timeoutMs: 300_000, ambiguousOnTimeout: true });
    if (!put.ok) throw new ProviderError(`YouTube upload failed (${put.status})`, put.status >= 500);
    const video = await json<{ id: string; snippet?: { publishedAt: string } }>(put);
    return { externalPostId: video.id, url: `https://www.youtube.com/shorts/${video.id}`, publishedAt: video.snippet?.publishedAt ?? new Date().toISOString() };
  }

  /** Reconcile by matching the title among the channel's most recent uploads. */
  async findByIdempotencyKey(account: ConnectedAccount, _key: string, title?: string | null): Promise<PublishResult | null> {
    const ch = await json<{ items: { contentDetails: { relatedPlaylists: { uploads: string } } }[] }>(await providerFetch(`${API}/channels?part=contentDetails&mine=true`, { headers: this.auth(account) }));
    const uploads = ch.items?.[0]?.contentDetails.relatedPlaylists.uploads;
    if (!uploads) return null;
    const items = await json<{ items: { snippet: { title: string; publishedAt: string; resourceId: { videoId: string } } }[] }>(await providerFetch(`${API}/playlistItems?part=snippet&maxResults=10&playlistId=${uploads}`, { headers: this.auth(account) }));
    const hit = title ? items.items.find((i) => i.snippet.title === title.slice(0, 100)) : undefined;
    return hit ? { externalPostId: hit.snippet.resourceId.videoId, url: `https://www.youtube.com/shorts/${hit.snippet.resourceId.videoId}`, publishedAt: hit.snippet.publishedAt } : null;
  }

  async reply(input: Parameters<SocialAdapter["reply"]>[0]) {
    if (input.channel !== "public_reply") throw new ProviderError("YouTube has no private messages; use a public reply", false);
    const r = await json<{ id: string }>(await providerFetch(`${API}/comments?part=snippet`, { method: "POST", headers: { ...this.auth(input.account), "content-type": "application/json" }, body: JSON.stringify({ snippet: { parentId: input.targetExternalId, textOriginal: input.text } }) }));
    return { externalId: r.id };
  }

  async metrics({ account, publication }: { account: ConnectedAccount; publication: Publication }): Promise<Pick<MetricSnapshot, "metrics" | "missing">> {
    const v = await json<{ items: { statistics: { viewCount?: string; likeCount?: string; commentCount?: string } }[] }>(await providerFetch(`${API}/videos?part=statistics&id=${publication.externalPostId}`, { headers: this.auth(account) }));
    const s = v.items?.[0]?.statistics ?? {};
    const missing: { metric: string; reason: string }[] = [
      { metric: "impressions", reason: "Available only in YouTube Studio / reporting jobs, not the Analytics API" },
      { metric: "saves", reason: "YouTube does not report saves" },
      { metric: "linkClicks", reason: "Shorts do not report link clicks; use UTM landing-page analytics" },
    ];
    let avgWatchPct: number | null = null;
    let shares: number | null = null;
    try {
      const day = (publication.publishedAt ?? new Date().toISOString()).slice(0, 10);
      const a = await json<{ rows?: number[][] }>(await providerFetch(`${ANALYTICS}?ids=channel==MINE&startDate=${day}&endDate=${new Date().toISOString().slice(0, 10)}&metrics=averageViewPercentage,shares&filters=video==${publication.externalPostId}`, { headers: this.auth(account) }));
      avgWatchPct = a.rows?.[0]?.[0] ?? null;
      shares = a.rows?.[0]?.[1] ?? null;
    } catch {
      missing.push({ metric: "avgWatchPct", reason: "YouTube Analytics data not available yet (usually lags 24-48h)" });
    }
    const n = (x?: string) => (x === undefined ? null : Number(x));
    return { metrics: { impressions: null, reach: null, views: n(s.viewCount), likes: n(s.likeCount), comments: n(s.commentCount), shares, saves: null, linkClicks: null, avgWatchPct }, missing };
  }
}
