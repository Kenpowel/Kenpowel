// WEBZ FIND orchestration: search -> dedupe -> verify website -> score -> store.
import config from '../config.js';
import { get, insert, update, event } from '../db.js';
import { searchPlaces } from './places.js';
import { verifyWebsite } from './verify.js';
import { detectIndustry } from '../build/industries.js';
import { domainOf, normPhone, log } from '../lib/util.js';
import { isSuppressed } from '../sell/compliance.js';

export function parseTargets(s = config.discovery.targets) {
  return s.split(',').map(t => t.trim()).filter(Boolean).map(t => {
    const [query, location] = t.split('|').map(x => x.trim());
    return { query, location: location || '' };
  });
}

export function findDuplicate(b) {
  if (b.source_id) {
    const r = get('SELECT id FROM businesses WHERE source=? AND source_id=?', b.source, b.source_id);
    if (r) return r.id;
  }
  const domain = domainOf(b.website);
  if (domain) { const r = get('SELECT id FROM businesses WHERE domain=?', domain); if (r) return r.id; }
  const phone = normPhone(b.phone);
  if (phone.length >= 7) { const r = get('SELECT id FROM businesses WHERE phone=?', phone); if (r) return r.id; }
  const r = get('SELECT id FROM businesses WHERE lower(name)=lower(?) AND lower(city)=lower(?)', b.name, b.city || '');
  return r?.id || null;
}

// Opportunity score 0-100: higher = more likely to buy.
export function scoreBusiness(b) {
  let s = 0;
  s += { none: 45, broken: 40, outdated: 30, modern: 0, unknown: 10 }[b.website_status] ?? 0;
  s += Math.min(20, Math.round((b.reviews || 0) / 10));     // established, real customers
  s += b.rating >= 4 ? 10 : b.rating >= 3 ? 5 : 0;
  s += b.email ? 15 : 0;                                    // reachable by permitted channel
  s += b.contact_form_url ? 5 : 0;
  s += b.phone ? 5 : 0;
  return Math.min(100, s);
}

export async function upsertAndVerify(raw, { verify = verifyWebsite } = {}) {
  if (raw.operational === false) return null;
  const dup = findDuplicate(raw);
  if (dup) return { id: dup, duplicate: true };
  const domain = domainOf(raw.website);
  if (isSuppressed(domain) || isSuppressed(normPhone(raw.phone))) return null;

  const v = await verify(raw.website);
  const row = {
    source: raw.source, source_id: raw.source_id, name: raw.name, category: raw.category,
    industry: detectIndustry(raw.category, raw.name), address: raw.address, city: raw.city, country: raw.country,
    phone: normPhone(raw.phone), email: raw.email || v.emails?.[0] || null, website: raw.website || null, domain,
    rating: raw.rating, reviews: raw.reviews, lat: raw.lat, lng: raw.lng,
    website_status: v.status, website_signals: { ...v.signals, title: v.signals?.title, description: v.signals?.description },
    contact_form_url: v.contactFormUrl || null, stage: 'verified',
  };
  row.score = scoreBusiness(row);
  const saved = insert('businesses', row);
  event('FIND', 'business.verified', `${row.name} — website: ${row.website_status} (score ${row.score})`, saved.id);
  return { id: saved.id, status: row.website_status, score: row.score };
}

export async function runDiscovery({ limit = config.discovery.perRunLimit, search = searchPlaces, verify = verifyWebsite } = {}) {
  const stats = { found: 0, added: 0, duplicates: 0, skipped: 0 };
  for (const { query, location } of parseTargets()) {
    if (stats.added >= limit) break;
    let places = [];
    try { places = await search(query, location); }
    catch (e) { event('FIND', 'error', `Search failed for "${query}" in ${location}: ${e.message}`); log('find', e.message); continue; }
    stats.found += places.length;
    for (const p of places) {
      if (stats.added >= limit) break;
      if (config.outreach.allowedCountries.length && p.country && !config.outreach.allowedCountries.includes(p.country)) { stats.skipped++; continue; }
      const r = await upsertAndVerify(p, { verify });
      if (!r) stats.skipped++; else if (r.duplicate) stats.duplicates++; else stats.added++;
    }
  }
  event('FIND', 'run.complete', `Discovery run: ${stats.added} new, ${stats.duplicates} duplicates, ${stats.skipped} skipped`, null, stats);
  return stats;
}

export { update };
