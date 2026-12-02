import crypto from 'node:crypto';

export const now = () => new Date().toISOString();
export const id = (prefix = '') => prefix + crypto.randomBytes(9).toString('base64url');
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'site';
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function domainOf(url) {
  if (!url || typeof url !== 'string') return null;
  try { return new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '').toLowerCase(); }
  catch { return null; }
}

export function normPhone(p) { return String(p || '').replace(/[^\d+]/g, ''); }

export function hmac(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export function safeEqual(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

export const log = (scope, msg, extra) =>
  console.log(`[${new Date().toISOString()}] [${scope}] ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}`);
