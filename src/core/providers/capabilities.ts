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
  tiktok: {
    publish: true,
    mediaFormats: ["Vertical MP4/WebM H.264, 9:16 recommended", "Up to the creator's max video duration (from creator_info)"],
    commentRead: false,
    commentReply: false,
    dmReply: "none",
    analytics: true,
    retentionMetrics: false,
    scheduling: "internal",
    authorization: "TikTok for Developers app with Content Posting API; scopes user.info.basic, video.publish, video.list. Unaudited apps can only post with privacy SELF_ONLY",
    quota: "Per-user rate limits on publish init and a daily cap of posts per creator",
    sandbox: true,
    status: "implemented_unverified",
    notes: "Direct Post via PULL_FROM_URL needs a verified domain or prefix; FILE_UPLOAD works without. Comment reading and replies are not available to standard apps, so engagement on TikTok is a manual handoff. Basic stats (views, likes, comments, shares) via video.list.",
  },
  linkedin: {
    publish: true,
    mediaFormats: ["Video MP4 (Videos API multipart upload)", "Image", "Document"],
    commentRead: true,
    commentReply: true,
    dmReply: "none",
    analytics: true,
    retentionMetrics: false,
    scheduling: "internal",
    authorization: "LinkedIn Page admin; Community Management API access; scopes w_organization_social, r_organization_social, rw_organization_admin",
    quota: "Per-app and per-member daily limits",
    sandbox: false,
    status: "implemented_unverified",
    notes: "Posts as the organization (urn:li:organization). Requires the LinkedIn-Version header. Comments and replies through socialActions. No messaging API for Pages.",
  },
  x: {
    publish: true,
    mediaFormats: ["Video MP4 H.264/AAC, up to 140 s for standard accounts", "Image", "GIF"],
    commentRead: true,
    commentReply: true,
    dmReply: "inbound_window",
    analytics: true,
    retentionMetrics: false,
    scheduling: "internal",
    authorization: "X API app with OAuth 2.0 user context; scopes tweet.read, tweet.write, users.read, media.write, dm.read, dm.write, offline.access",
    quota: "Depends on the X API access tier or usage plan; posts and reads are metered",
    sandbox: false,
    status: "implemented_unverified",
    notes: "Posts are limited to 280 characters (links count as 23). Replies to mentions via in_reply_to; DMs only to people who messaged first. Mention webhooks require the Account Activity API on an eligible tier; otherwise poll mentions.",
  },
  pinterest: {
    publish: true,
    mediaFormats: ["Video Pin MP4/MOV, 9:16 or 2:3 recommended", "Image Pin"],
    commentRead: false,
    commentReply: false,
    dmReply: "none",
    analytics: true,
    retentionMetrics: true,
    scheduling: "internal",
    authorization: "Pinterest API v5 business account; scopes pins:write, pins:read, boards:read, user_accounts:read. Trial access is limited until upgraded to Standard",
    quota: "Per-app rate limits by access tier",
    sandbox: true,
    status: "implemented_unverified",
    notes: "Each account needs a target board (config.boardId). Pins carry an outbound link, so UTM clicks are measurable. No comment API: engagement is a manual handoff.",
  },
  telegram: { publish: true, mediaFormats: ["Video", "Image", "Text"], commentRead: false, commentReply: false, dmReply: "opt_in_only", analytics: false, retentionMetrics: false, scheduling: "internal", authorization: "Bot token, bot added as channel admin", quota: "Bot API rate limits", sandbox: true, status: "planned", notes: "Later target. Bots can only message users who started them." },
  whatsapp: { publish: false, mediaFormats: [], commentRead: false, commentReply: false, dmReply: "opt_in_only", analytics: false, retentionMetrics: false, scheduling: "internal", authorization: "WhatsApp Business Platform; approved templates outside the customer service window", quota: "Messaging tier limits", sandbox: true, status: "planned", notes: "Follow-up channel only, for leads with explicit opt-in." },
};

export function capabilityFor(p: Platform): Capabilities {
  return { ...MATRIX[p], mediaFormats: [...MATRIX[p].mediaFormats] };
}

export const ALL_PLATFORMS = Object.keys(MATRIX) as Platform[];
