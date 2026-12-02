// Outreach guardrails. Every outbound message passes through canContact() first.
// Rules: business contact data only, identify sender, one-click opt-out honoured forever,
// per-domain cooldown, daily volume cap, country allow-list, robots.txt + no CAPTCHA bypass for forms.
import config from '../config.js';
import { get, insert, all } from '../db.js';
import { hmac, safeEqual, domainOf } from '../lib/util.js';

export function isSuppressed(value) {
  if (!value) return false;
  const v = String(value).toLowerCase();
  if (get('SELECT 1 FROM suppression WHERE value=?', v)) return true;
  const d = v.includes('@') ? v.split('@')[1] : null;
  return d ? !!get('SELECT 1 FROM suppression WHERE value=?', d) : false;
}

export function suppress(value, reason = 'opt_out') {
  if (!value || get('SELECT 1 FROM suppression WHERE value=?', String(value).toLowerCase())) return;
  insert('suppression', { value: String(value).toLowerCase(), reason });
}

export function suppressBusiness(b, reason = 'opt_out') {
  for (const v of [b.email, b.domain, b.phone].filter(Boolean)) suppress(v, reason);
}

export const unsubToken = businessId => hmac(config.secret, `unsub:${businessId}`).slice(0, 32);
export const verifyUnsubToken = (businessId, token) => safeEqual(unsubToken(businessId), token || '');
export const unsubUrl = businessId => `${config.publicUrl}/unsubscribe/${businessId}/${unsubToken(businessId)}`;

export function sentToday() {
  const since = new Date(); since.setUTCHours(0, 0, 0, 0);
  return all(`SELECT COUNT(*) n FROM outreach WHERE status IN ('sent','dry_run') AND sent_at>=?`, since.toISOString())[0].n;
}

export function canContact(b, { step = 0 } = {}) {
  if (['suppressed', 'won', 'lost', 'replied'].includes(b.stage)) return { ok: false, reason: `stage_${b.stage}` };
  if (isSuppressed(b.email) || isSuppressed(b.domain) || isSuppressed(b.phone)) return { ok: false, reason: 'suppressed' };
  if (config.outreach.allowedCountries.length && b.country && !config.outreach.allowedCountries.includes(b.country))
    return { ok: false, reason: 'country_not_allowed' };
  if (sentToday() >= config.outreach.dailyCap) return { ok: false, reason: 'daily_cap_reached' };
  if (step === 0) {
    const cooldown = new Date(Date.now() - config.outreach.perDomainCooldownDays * 864e5).toISOString();
    const recent = b.domain && get(`SELECT 1 FROM outreach o JOIN businesses x ON x.id=o.business_id
      WHERE x.domain=? AND o.status IN ('sent','dry_run') AND o.sent_at>=?`, b.domain, cooldown);
    if (recent) return { ok: false, reason: 'domain_cooldown' };
    if (get(`SELECT 1 FROM outreach WHERE business_id=? AND step=0 AND status IN ('sent','dry_run','awaiting_approval')`, b.id))
      return { ok: false, reason: 'already_contacted' };
  }
  if (step > config.outreach.maxFollowUps) return { ok: false, reason: 'max_followups' };
  return { ok: true };
}

// robots.txt check for automated form submission.
export async function robotsAllows(url, { fetchImpl = fetch, ua = 'WEBZ' } = {}) {
  try {
    const u = new URL(url);
    const res = await fetchImpl(`${u.origin}/robots.txt`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return true;
    return robotsTxtAllows(await res.text(), u.pathname, ua);
  } catch { return true; }
}

export function robotsTxtAllows(txt, path, ua = 'WEBZ') {
  let applies = false, rules = [], anyRules = [], current = null;
  for (const raw of txt.split('\n')) {
    const line = raw.split('#')[0].trim();
    const [k, ...rest] = line.split(':'); const v = rest.join(':').trim();
    if (!k) continue;
    if (/^user-agent$/i.test(k)) { current = v; applies = v === '*' || v.toLowerCase() === ua.toLowerCase(); continue; }
    if (/^disallow$/i.test(k) && applies && v) (current === '*' ? anyRules : rules).push(v);
  }
  const list = rules.length ? rules : anyRules;
  return !list.some(r => path.startsWith(r));
}

export const domainFromUrl = domainOf;
