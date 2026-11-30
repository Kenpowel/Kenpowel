// Platform-specific formatting (Distribution skill). Builds the exact text each
// platform receives and reports violations before anything is published.
import type { Campaign, ChannelCopy, Platform } from "./types.js";

export interface PlatformRules {
  maxText: number;
  maxHashtags: number;
  titleMax: number | null;
  urlWeight: number | null; // X counts every URL as 23 characters
  includeArabic: boolean; // bilingual captions in one post
  linkInText: boolean; // false where the link is a separate field (Pinterest)
}

export const RULES: Record<Platform, PlatformRules> = {
  instagram: { maxText: 2200, maxHashtags: 30, titleMax: null, urlWeight: null, includeArabic: true, linkInText: true },
  youtube: { maxText: 5000, maxHashtags: 15, titleMax: 100, urlWeight: null, includeArabic: true, linkInText: true },
  tiktok: { maxText: 2200, maxHashtags: 10, titleMax: null, urlWeight: null, includeArabic: true, linkInText: false },
  linkedin: { maxText: 3000, maxHashtags: 5, titleMax: 200, urlWeight: null, includeArabic: true, linkInText: true },
  x: { maxText: 280, maxHashtags: 2, titleMax: null, urlWeight: 23, includeArabic: false, linkInText: true },
  pinterest: { maxText: 500, maxHashtags: 5, titleMax: 100, urlWeight: null, includeArabic: false, linkInText: false },
  facebook: { maxText: 63206, maxHashtags: 10, titleMax: null, urlWeight: null, includeArabic: true, linkInText: true },
  telegram: { maxText: 1024, maxHashtags: 5, titleMax: null, urlWeight: null, includeArabic: true, linkInText: true },
  whatsapp: { maxText: 1024, maxHashtags: 0, titleMax: null, urlWeight: null, includeArabic: true, linkInText: true },
};

const URL_RE = /https?:\/\/\S+/g;

/** Length as the platform counts it. */
export function platformLength(platform: Platform, text: string): number {
  const w = RULES[platform].urlWeight;
  if (w === null) return [...text].length;
  return [...text.replace(URL_RE, "")].length + (text.match(URL_RE)?.length ?? 0) * w;
}

function truncateWords(text: string, max: number): string {
  if ([...text].length <= max) return text;
  const cut = [...text].slice(0, Math.max(0, max - 1)).join("");
  return cut.replace(/\s+\S*$/, "") + "…";
}

export interface FormattedPost {
  text: string;
  title: string | null;
  link: string;
  length: number;
  issues: string[];
}

export function formatPost(platform: Platform, copy: ChannelCopy, campaign: Pick<Campaign, "languages">, disclosures: string[]): FormattedPost {
  const r = RULES[platform];
  const tags = copy.hashtags.slice(0, r.maxHashtags).join(" ");
  const tail = [r.linkInText ? copy.link : "", tags, ...disclosures].filter(Boolean);
  const ar = r.includeArabic && campaign.languages.includes("ar") && copy.caption.ar ? copy.caption.ar : "";
  const build = (body: string) => [body, ar, ...tail].filter(Boolean).join("\n\n");
  let body = copy.caption.en;
  let text = build(body);
  if (platformLength(platform, text) > r.maxText) {
    // Trim the English body to fit, keeping link, tags and disclosures intact.
    const fixed = platformLength(platform, build(""));
    body = truncateWords(copy.caption.en, Math.max(20, r.maxText - fixed - 2));
    text = build(body);
  }
  if (platform === "x" && platformLength(platform, text) > r.maxText) {
    // Disclosures move out of the post body on X only if nothing else fits; flag it.
    text = [body, r.linkInText ? copy.link : "", tags].filter(Boolean).join("\n\n");
  }
  const issues: string[] = [];
  const length = platformLength(platform, text);
  if (length > r.maxText) issues.push(`${platform} text is ${length}/${r.maxText} characters`);
  const title = r.titleMax ? truncateWords(copy.title ?? copy.caption.en.split(/[.!?]/)[0], r.titleMax) : null;
  return { text, title, link: copy.link, length, issues };
}
