import type { Capabilities, Platform } from "../types.js";

/**
 * Capability matrix per platform for the *live* adapter. Written from the
 * providers' public documentation as known at build time. "implemented_unverified"
 * means the adapter code exists but has not been exercised against a real
 * account in this build: re-verify endpoints, scopes, app review and quotas
 * in the provider docs before switching an account from dry run to live.
 */
const MATRIX: Record<Platform, Capabilities> = {
  instagram: {
    publish: true,
    mediaFormats: ["Reels MP4/MOV 9:16, H.264/HEVC, AAC", "Image JPEG", "Carousel"],
    commentRead: true,
    commentReply: true,
    dmReply: "inbound_window",
    analytics: true,
    retentionMetrics: false,
    scheduling: "internal",
    authorization: "Instagram professional account; OAuth scopes instagram_business_basic, instagram_business_content_publish, instagram_business_manage_comments, instagram_business_manage_messages; Meta app review for advanced access",
    quota: "Content publishing limited per account per rolling 24h (check /content_publishing_limit); Graph API rate limits apply",
    sandbox: true,
    status: "implemented_unverified",
    notes: "Media must be at a public HTTPS URL for the container step. Private replies to a comment are allowed within the provider's window; DMs only inside the inbound messaging window. Average watch time is available for Reels but not a retention curve.",
  },
  youtube: {
    publish: true,
    mediaFormats: ["Shorts: vertical video up to the current Shorts length limit", "MP4 H.264 + AAC recommended"],
    commentRead: true,
    commentReply: true,
    dmReply: "none",
    analytics: true,
    retentionMetrics: true,
    scheduling: "native",
    authorization: "Google OAuth scopes youtube.upload, youtube.force-ssl, yt-analytics.readonly; uploads from unaudited API projects stay private until the project passes YouTube's audit",
    quota: "YouTube Data API daily unit quota (default 10,000); videos.insert is one of the most expensive calls",
    sandbox: false,
    status: "implemented_unverified",
    notes: "No direct messages on YouTube. Retention (averageViewPercentage) via YouTube Analytics API. Native scheduling with status.publishAt on a private upload.",
  },
  facebook: { publish: true, mediaFormats: ["Reels", "Video", "Image"], commentRead: true, commentReply: true, dmReply: "inbound_window", analytics: true, retentionMetrics: true, scheduling: "native", authorization: "Facebook Page; pages_manage_posts, pages_read_engagement, pages_messaging", quota: "Graph API rate limits", sandbox: true, status: "planned", notes: "Later target. Actions hidden; use manual handoff." },
  tiktok: { publish: true, mediaFormats: ["Vertical video"], commentRead: false, commentReply: false, dmReply: "none", analytics: true, retentionMetrics: false, scheduling: "internal", authorization: "TikTok Content Posting API; app audit required for public posting", quota: "Per-creator posting caps", sandbox: true, status: "planned", notes: "Later target. Unaudited apps post privately only." },
  linkedin: { publish: true, mediaFormats: ["Video", "Image", "Document"], commentRead: true, commentReply: true, dmReply: "none", analytics: true, retentionMetrics: false, scheduling: "internal", authorization: "LinkedIn Page admin; Community Management API access", quota: "Per-app daily limits", sandbox: false, status: "planned", notes: "Later target." },
  x: { publish: true, mediaFormats: ["Video", "Image"], commentRead: true, commentReply: true, dmReply: "none", analytics: true, retentionMetrics: false, scheduling: "internal", authorization: "X API paid tier", quota: "Tier-dependent", sandbox: false, status: "planned", notes: "Later target." },
  pinterest: { publish: true, mediaFormats: ["Video Pin", "Image Pin"], commentRead: false, commentReply: false, dmReply: "none", analytics: true, retentionMetrics: false, scheduling: "internal", authorization: "Pinterest API v5 with pins:write", quota: "Per-app limits", sandbox: true, status: "planned", notes: "Later target." },
  telegram: { publish: true, mediaFormats: ["Video", "Image", "Text"], commentRead: false, commentReply: false, dmReply: "opt_in_only", analytics: false, retentionMetrics: false, scheduling: "internal", authorization: "Bot token, bot added as channel admin", quota: "Bot API rate limits", sandbox: true, status: "planned", notes: "Later target. Bots can only message users who started them." },
  whatsapp: { publish: false, mediaFormats: [], commentRead: false, commentReply: false, dmReply: "opt_in_only", analytics: false, retentionMetrics: false, scheduling: "internal", authorization: "WhatsApp Business Platform; approved templates outside the customer service window", quota: "Messaging tier limits", sandbox: true, status: "planned", notes: "Follow-up channel only, for leads with explicit opt-in." },
};

export function capabilityFor(p: Platform): Capabilities {
  return { ...MATRIX[p], mediaFormats: [...MATRIX[p].mediaFormats] };
}

export const ALL_PLATFORMS = Object.keys(MATRIX) as Platform[];
