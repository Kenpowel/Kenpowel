// LinkedIn adapter: Videos API multipart upload + Posts API as an organization,
// comment replies via socialActions, and post statistics.
// Status: implemented, NOT verified against a live Page in this build.
// Requires Community Management API access and a LinkedIn-Version header.
import { ProviderError } from "../../core/errors.js";
import { capabilityFor } from "../../core/providers/capabilities.js";
import type { PublishRequest, PublishResult, SocialAdapter } from "../../core/providers/ports.js";
import type { ConnectedAccount, MetricSnapshot, Publication } from "../../core/types.js";
import { json, providerFetch } from "./http.js";

const API = process.env.LINKEDIN_API_BASE ?? "https://api.linkedin.com/rest";
const VERSION = process.env.LINKEDIN_VERSION ?? "202510";

export class LinkedInAdapter implements SocialAdapter {
  readonly platform = "linkedin" as const;
  constructor(private token: (a: ConnectedAccount) => string, private readMedia: (url: string) => Uint8Array, private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}

  capabilities(account: ConnectedAccount) {
    const c = capabilityFor("linkedin");
    return { ...c, notes: `${c.notes} Account mode: ${account.mode}.` };
  }

  private h(a: ConnectedAccount, json = true) {
    return { authorization: `Bearer ${this.token(a)}`, "linkedin-version": VERSION, "x-restli-protocol-version": "2.0.0", ...(json ? { "content-type": "application/json" } : {}) };
  }

  private owner(a: ConnectedAccount) {
    const urn = a.config?.organizationUrn || (a.externalId.startsWith("urn:li:") ? a.externalId : "");
    if (!urn) throw new ProviderError("Set the LinkedIn organization URN (config.organizationUrn) for this account", false);
    return urn;
  }

  private async fail(res: Response, what: string): Promise<never> {
    const body = await res.text().catch(() => "");
    throw new ProviderError(`LinkedIn ${what} failed (${res.status}): ${body.slice(0, 200)}`, res.status >= 500);
  }

  private async uploadVideo(account: ConnectedAccount, bytes: Uint8Array): Promise<string> {
    const owner = this.owner(account);
    const initRes = await providerFetch(`${API}/videos?action=initializeUpload`, { method: "POST", headers: this.h(account), body: JSON.stringify({ initializeUploadRequest: { owner, fileSizeBytes: bytes.length, uploadCaptions: false, uploadThumbnail: false } }) });
    if (!initRes.ok) await this.fail(initRes, "video init");
    const init = await json<{ value: { video: string; uploadToken: string; uploadInstructions: { uploadUrl: string; firstByte: number; lastByte: number }[] } }>(initRes);
    const etags: string[] = [];
    for (const part of init.value.uploadInstructions) {
      const r = await providerFetch(part.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: Buffer.from(bytes.subarray(part.firstByte, part.lastByte + 1)), timeoutMs: 180_000 });
      if (!r.ok) await this.fail(r, "video part upload");
      etags.push(r.headers.get("etag") ?? "");
    }
    const fin = await providerFetch(`${API}/videos?action=finalizeUpload`, { method: "POST", headers: this.h(account), body: JSON.stringify({ finalizeUploadRequest: { video: init.value.video, uploadToken: init.value.uploadToken ?? "", uploadedPartIds: etags } }) });
    if (!fin.ok) await this.fail(fin, "video finalize");
    for (let i = 0; i < 30; i++) {
      const st = await json<{ status?: string }>(await providerFetch(`${API}/videos/${encodeURIComponent(init.value.video)}`, { headers: this.h(account, false) }));
      if (st.status === "AVAILABLE") break;
      if (st.status === "PROCESSING_FAILED") throw new ProviderError("LinkedIn could not process the video", false);
      await this.sleep(3000);
    }
    return init.value.video;
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    const { account } = req;
    const author = this.owner(account);
    const video = req.videoUrl ? await this.uploadVideo(account, this.readMedia(req.videoUrl)) : null;
    const res = await providerFetch(`${API}/posts`, {
      method: "POST",
      headers: this.h(account),
      body: JSON.stringify({
        author, commentary: req.caption.slice(0, 3000), visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(video ? { content: { media: { title: (req.title ?? "").slice(0, 200), id: video } } } : {}),
        lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
      }),
      ambiguousOnTimeout: true,
    });
    if (res.status !== 201 && !res.ok) await this.fail(res, "post");
    const urn = res.headers.get("x-restli-id") ?? res.headers.get("x-linkedin-id") ?? "";
    if (!urn) throw new ProviderError("LinkedIn did not return the post URN", true);
    return { externalPostId: urn, url: `https://www.linkedin.com/feed/update/${urn}`, publishedAt: new Date().toISOString() };
  }

  /** Reconcile by matching commentary among the organization's latest posts. */
  async findByIdempotencyKey(account: ConnectedAccount, _key: string, caption?: string | null): Promise<PublishResult | null> {
    const author = encodeURIComponent(this.owner(account));
    const r = await json<{ elements?: { id: string; commentary?: string; createdAt?: number }[] }>(await providerFetch(`${API}/posts?author=${author}&q=author&count=10&sortBy=LAST_MODIFIED`, { headers: this.h(account, false) }));
    const hit = caption ? r.elements?.find((p) => p.commentary === caption.slice(0, 3000)) : undefined;
    return hit ? { externalPostId: hit.id, url: `https://www.linkedin.com/feed/update/${hit.id}`, publishedAt: new Date(hit.createdAt ?? Date.now()).toISOString() } : null;
  }

  async reply(input: Parameters<SocialAdapter["reply"]>[0]) {
    if (input.channel !== "public_reply") throw new ProviderError("LinkedIn Pages have no messaging API; reply publicly or hand off", false);
    const actor = this.owner(input.account);
    // targetExternalId is the comment URN (urn:li:comment:(activity,id)); replies nest under its parent post.
    const parentPost = input.targetExternalId.match(/urn:li:comment:\((urn:li:[^,]+),/)?.[1] ?? input.targetExternalId;
    const res = await providerFetch(`${API}/socialActions/${encodeURIComponent(parentPost)}/comments`, {
      method: "POST", headers: this.h(input.account),
      body: JSON.stringify({ actor, object: parentPost, parentComment: input.targetExternalId, message: { text: input.text } }),
    });
    if (!res.ok) await this.fail(res, "comment reply");
    return { externalId: res.headers.get("x-restli-id") ?? `li_reply_${Date.now()}` };
  }

  async metrics({ account, publication }: { account: ConnectedAccount; publication: Publication }): Promise<Pick<MetricSnapshot, "metrics" | "missing">> {
    const org = encodeURIComponent(this.owner(account));
    const share = encodeURIComponent(publication.externalPostId ?? "");
    const kind = (publication.externalPostId ?? "").includes(":ugcPost:") ? "ugcPosts" : "shares";
    const r = await json<{ elements?: { totalShareStatistics: { impressionCount?: number; likeCount?: number; commentCount?: number; shareCount?: number; clickCount?: number; uniqueImpressionsCount?: number } }[] }>(
      await providerFetch(`${API}/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${org}&${kind}=List(${share})`, { headers: this.h(account, false) }),
    );
    const s = r.elements?.[0]?.totalShareStatistics ?? {};
    return {
      metrics: { impressions: s.impressionCount ?? null, reach: s.uniqueImpressionsCount ?? null, views: s.impressionCount ?? null, likes: s.likeCount ?? null, comments: s.commentCount ?? null, shares: s.shareCount ?? null, saves: null, linkClicks: s.clickCount ?? null, avgWatchPct: null },
      missing: [
        { metric: "saves", reason: "LinkedIn does not report saves" },
        { metric: "avgWatchPct", reason: "Video retention is not exposed for organization posts" },
        ...(s.uniqueImpressionsCount === undefined ? [{ metric: "reach", reason: "Unique impressions not returned" }] : []),
      ],
    };
  }
}
