// Pinterest adapter: API v5 video media upload + Pin creation with an outbound
// link, and Pin analytics. No comment API, so replies are a manual handoff.
// Status: implemented, NOT verified against a live account in this build.
import { ProviderError } from "../../core/errors.js";
import { capabilityFor } from "../../core/providers/capabilities.js";
import type { PublishRequest, PublishResult, SocialAdapter } from "../../core/providers/ports.js";
import type { ConnectedAccount, MetricSnapshot, Publication } from "../../core/types.js";
import { json, providerFetch } from "./http.js";

const API = process.env.PINTEREST_API_BASE ?? "https://api.pinterest.com/v5";

export class PinterestAdapter implements SocialAdapter {
  readonly platform = "pinterest" as const;
  constructor(private token: (a: ConnectedAccount) => string, private readMedia: (url: string) => Uint8Array, private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}

  capabilities(account: ConnectedAccount) {
    const c = capabilityFor("pinterest");
    return { ...c, notes: `${c.notes} Account mode: ${account.mode}.` };
  }

  private h(a: ConnectedAccount) {
    return { authorization: `Bearer ${this.token(a)}`, "content-type": "application/json" };
  }

  private board(a: ConnectedAccount) {
    const b = a.config?.boardId;
    if (!b) throw new ProviderError("Choose a Pinterest board for this account (config.boardId)", false);
    return b;
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const { account } = req;
    const board_id = this.board(account);
    if (!req.videoUrl) throw new ProviderError("No rendered video to publish", false);
    // 1. Register the upload and send the file to the returned upload URL with its signed parameters.
    const reg = await json<{ media_id: string; upload_url: string; upload_parameters: Record<string, string>; message?: string }>(await providerFetch(`${API}/media`, { method: "POST", headers: this.h(account), body: JSON.stringify({ media_type: "video" }) }));
    if (!reg.media_id) throw new ProviderError(`Pinterest media register failed: ${reg.message ?? "unknown"}`, false);
    const form = new FormData();
    for (const [k, v] of Object.entries(reg.upload_parameters)) form.append(k, v);
    form.append("file", new Blob([Buffer.from(this.readMedia(req.videoUrl))], { type: "video/mp4" }));
    const up = await providerFetch(reg.upload_url, { method: "POST", body: form, timeoutMs: 300_000 });
    if (!up.ok) throw new ProviderError(`Pinterest upload failed (${up.status})`, up.status >= 500);
    for (let i = 0; i < 40; i++) {
      const st = await json<{ status: string }>(await providerFetch(`${API}/media/${reg.media_id}`, { headers: this.h(account) }));
      if (st.status === "succeeded") break;
      if (st.status === "failed") throw new ProviderError("Pinterest could not process the video", false);
      await this.sleep(3000);
    }
    // 2. Create the Pin; the link carries the campaign UTM parameters.
    const pin = await json<{ id: string; created_at?: string; message?: string }>(await providerFetch(`${API}/pins`, {
      method: "POST",
      headers: this.h(account),
      body: JSON.stringify({
        board_id, title: (req.title ?? "").slice(0, 100), description: req.caption.slice(0, 500), link: req.link ?? undefined,
        media_source: { source_type: "video_id", media_id: reg.media_id, cover_image_key_frame_time: 1 },
      }),
      ambiguousOnTimeout: true,
    }));
    if (!pin.id) throw new ProviderError(`Pinterest pin create failed: ${pin.message ?? "unknown"}`, false);
    return { externalPostId: pin.id, url: `https://www.pinterest.com/pin/${pin.id}/`, publishedAt: pin.created_at ?? new Date().toISOString() };
  }

  /** Reconcile by matching the description among the board's latest Pins. */
  async findByIdempotencyKey(account: ConnectedAccount, _key: string, caption?: string | null): Promise<PublishResult | null> {
    const r = await json<{ items?: { id: string; description?: string; created_at: string }[] }>(await providerFetch(`${API}/boards/${this.board(account)}/pins?page_size=10`, { headers: this.h(account) }));
    const hit = caption ? r.items?.find((p) => p.description === caption.slice(0, 500)) : undefined;
    return hit ? { externalPostId: hit.id, url: `https://www.pinterest.com/pin/${hit.id}/`, publishedAt: hit.created_at } : null;
  }

  async reply(): Promise<{ externalId: string }> {
    throw new ProviderError("Pinterest has no comment API; reply in Pinterest (manual handoff)", false);
  }

  async metrics({ account, publication }: { account: ConnectedAccount; publication: Publication }): Promise<Pick<MetricSnapshot, "metrics" | "missing">> {
    const start = (publication.publishedAt ?? new Date().toISOString()).slice(0, 10);
    const end = new Date().toISOString().slice(0, 10);
    const types = "IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK,VIDEO_MRC_VIEW,VIDEO_AVG_WATCH_TIME";
    const r = await json<{ all?: { lifetime_metrics?: Record<string, number> } }>(await providerFetch(`${API}/pins/${publication.externalPostId}/analytics?start_date=${start}&end_date=${end}&metric_types=${types}`, { headers: this.h(account) }));
    const m = r.all?.lifetime_metrics ?? {};
    const n = (k: string) => (typeof m[k] === "number" ? m[k] : null);
    const views = n("VIDEO_MRC_VIEW");
    return {
      metrics: { impressions: n("IMPRESSION"), reach: null, views, likes: null, comments: null, shares: null, saves: n("SAVE"), linkClicks: n("OUTBOUND_CLICK"), avgWatchPct: null },
      missing: [
        { metric: "reach", reason: "Pin analytics report impressions, not unique reach" },
        { metric: "likes", reason: "Pinterest reports saves instead of likes" },
        { metric: "comments", reason: "Not reported for Pins" },
        { metric: "shares", reason: "Not reported for Pins" },
        { metric: "avgWatchPct", reason: `Pinterest reports average watch time in seconds (${n("VIDEO_AVG_WATCH_TIME") ?? "n/a"}), not a percentage` },
      ],
    };
  }
}
