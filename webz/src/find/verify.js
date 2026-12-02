// Classifies a business website: none | broken | outdated | modern.
// Also extracts public business contact emails and the contact-form page.
import config from '../config.js';

const UA = 'Mozilla/5.0 (compatible; WEBZ-SiteAudit/1.0; +https://intelsity.com/webz/bot)';

export async function fetchText(url, { timeoutMs = 12000, fetchImpl = fetch } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: ctrl.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, url: res.url || url, text, headers: res.headers };
  } catch (e) {
    return { ok: false, status: 0, url, text: '', error: String(e.message || e) };
  } finally { clearTimeout(t); }
}

// Pure function so it can be unit tested without network.
export function analyzeHtml(html, { finalUrl = '', status = 200, outdatedYear = config.discovery.outdatedYearThreshold } = {}) {
  const h = html || '';
  const lower = h.toLowerCase();
  const signals = {};
  signals.https = finalUrl.startsWith('https://');
  signals.viewport = /<meta[^>]+name=["']?viewport/i.test(h);
  const years = [...h.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)].map(m => +m[1]).filter(y => y > 1995 && y < 2100);
  signals.copyrightYear = years.length ? Math.max(...years) : null;
  const jq = lower.match(/jquery[.-]?(\d)\.(\d+)/);
  signals.oldJquery = jq ? (+jq[1] < 3) : false;
  signals.flash = /\.swf|shockwave-flash/i.test(h);
  signals.tableLayout = (lower.match(/<table/g) || []).length > 5 && !/<(main|section|article)\b/.test(lower);
  signals.fontTags = /<font\b/.test(lower);
  signals.builderParked = /(domain (is )?for sale|parked free|this domain may be for sale|coming soon|under construction|godaddy\.com\/park|sedoparking)/i.test(h);
  signals.wordcount = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
  signals.generator = (h.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)/i) || [])[1] || null;
  signals.title = (h.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1]?.trim() || null;
  signals.description = (h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i) || [])[1] || null;

  let status_;
  const reasons = [];
  if (!status || status >= 400 || signals.builderParked || signals.wordcount < 30) {
    status_ = 'broken';
    reasons.push(!status ? 'unreachable' : status >= 400 ? `http_${status}` : signals.builderParked ? 'parked_or_placeholder' : 'almost_empty');
  } else {
    let debt = 0;
    if (!signals.viewport) { debt += 3; reasons.push('not_mobile_friendly'); }
    if (!signals.https) { debt += 2; reasons.push('no_https'); }
    if (signals.copyrightYear && signals.copyrightYear <= outdatedYear) { debt += 2; reasons.push(`copyright_${signals.copyrightYear}`); }
    if (signals.oldJquery) { debt += 1; reasons.push('old_jquery'); }
    if (signals.flash) { debt += 3; reasons.push('flash'); }
    if (signals.tableLayout) { debt += 2; reasons.push('table_layout'); }
    if (signals.fontTags) { debt += 1; reasons.push('font_tags'); }
    if (!signals.description) { debt += 1; reasons.push('no_meta_description'); }
    signals.debt = debt;
    status_ = debt >= 3 ? 'outdated' : 'modern';
  }
  signals.reasons = reasons;
  return { status: status_, signals };
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const JUNK_EMAIL = /(example\.|sentry|wixpress|\.png|\.jpg|\.gif|\.webp|@2x|domain\.com|email\.com|yourdomain|noreply|no-reply)/i;

export function extractEmails(html, domain) {
  const set = new Set();
  for (const m of (html || '').matchAll(/mailto:([^"'?>\s]+)/gi)) set.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of (html || '').matchAll(EMAIL_RE)) set.add(m[0].toLowerCase());
  const list = [...set].filter(e => !JUNK_EMAIL.test(e));
  // Prefer role addresses on the business's own domain (info@, contact@, sales@).
  const score = e => (domain && e.endsWith('@' + domain) ? 0 : 1) * 10 + (/^(info|contact|hello|sales|enquir|inquir|office|admin)/.test(e) ? 0 : 5);
  return list.sort((a, b) => score(a) - score(b));
}

export function findContactLinks(html, baseUrl) {
  const links = [];
  for (const m of (html || '').matchAll(/<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = m[2].replace(/<[^>]+>/g, '').trim().toLowerCase();
    const href = m[1];
    if (/contact|enquir|inquir|get-in-touch|reach-us|اتصل/.test(href.toLowerCase() + ' ' + text)) {
      try { links.push(new URL(href, baseUrl).href); } catch { /* ignore */ }
    }
  }
  return [...new Set(links)].slice(0, 3);
}

export function hasForm(html) {
  return /<form\b[\s\S]*?(<textarea|type=["']?email)[\s\S]*?<\/form>/i.test(html || '');
}

export async function verifyWebsite(website, opts = {}) {
  if (!website) return { status: 'none', signals: { reasons: ['no_website_listed'] }, emails: [], contactFormUrl: null };
  const url = /^https?:/i.test(website) ? website : `http://${website}`;
  const page = await fetchText(url, opts);
  const { status, signals } = analyzeHtml(page.text, { finalUrl: page.url, status: page.status });
  if (page.error) signals.error = page.error;
  // Social profiles listed as "website" mean they effectively have no site.
  if (/facebook\.com|instagram\.com|linktr\.ee|wa\.me|tiktok\.com/i.test(url)) {
    return { status: 'none', signals: { reasons: ['social_profile_only'], social: url }, emails: [], contactFormUrl: null };
  }
  let domain; try { domain = new URL(page.url).hostname.replace(/^www\./, ''); } catch { /* */ }
  let emails = extractEmails(page.text, domain);
  let contactFormUrl = hasForm(page.text) ? page.url : null;
  if (page.ok) {
    for (const link of findContactLinks(page.text, page.url)) {
      const sub = await fetchText(link, opts);
      emails = [...new Set([...emails, ...extractEmails(sub.text, domain)])];
      if (!contactFormUrl && hasForm(sub.text)) contactFormUrl = sub.url;
      if (emails.length && contactFormUrl) break;
    }
  }
  return { status, signals, emails, contactFormUrl, html: page.text, finalUrl: page.url };
}
