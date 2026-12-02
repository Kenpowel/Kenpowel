// WEBZ BUILD - turns a verified business into a ready-to-share preview website.
import config from '../config.js';
import { get, all, insert, update, event, run } from '../db.js';
import { generateSpec } from './content.js';
import { renderSite } from './render.js';
import { extractExisting } from './redesign.js';
import { staticQa } from './qa.js';
import { fetchText } from '../find/verify.js';
import { slugify, id } from '../lib/util.js';

function uniqueSlug(name, city) {
  const base = slugify(`${name} ${city || ''}`);
  let slug = base, i = 2;
  while (get('SELECT 1 FROM sites WHERE slug=?', slug)) slug = `${base}-${i++}`;
  return slug;
}

export async function buildSiteFor(businessId, { fetchPage = fetchText } = {}) {
  const b = get('SELECT * FROM businesses WHERE id=?', businessId);
  if (!b) throw new Error(`business ${businessId} not found`);
  const existingSite = get('SELECT * FROM sites WHERE business_id=?', businessId);
  if (existingSite) return existingSite;

  const kind = b.website && ['outdated', 'broken'].includes(b.website_status) ? 'redesign' : 'new';
  let existing = null;
  if (kind === 'redesign' && b.website_status === 'outdated') {
    const page = await fetchPage(b.website);
    if (page.ok) existing = extractExisting(page.text);
  }
  const { spec, engine } = await generateSpec(b, { existing });
  if (existing?.themeColor) spec.palette.primary = existing.themeColor; // keep their brand colour

  const slug = uniqueSlug(b.name, b.city);
  const html = renderSite(spec, b, { preview: true, slug, publicUrl: config.publicUrl });
  const qa = staticQa(html);
  const site = insert('sites', {
    id: id('sit_'), business_id: b.id, slug, kind, content: spec, html, qa,
    status: qa.passed ? 'preview' : 'qa_failed',
  });
  insert('site_versions', { site_id: site.id, version: 1, content: spec, html, note: `initial (${engine})` });
  update('businesses', b.id, { stage: qa.passed ? 'built' : 'build_failed' });
  event('BUILD', qa.passed ? 'site.built' : 'site.qa_failed',
    `${kind === 'redesign' ? 'Redesign' : 'New site'} for ${b.name} via ${engine} → /p/${slug}`, b.id);
  return get('SELECT * FROM sites WHERE id=?', site.id);
}

export async function runFactory({ limit = config.autopilot.buildPerRun, minScore = 40 } = {}) {
  const queue = all(`SELECT id FROM businesses WHERE stage='verified' AND website_status IN ('none','broken','outdated')
                     AND score>=? ORDER BY score DESC LIMIT ?`, minScore, limit);
  let built = 0;
  for (const { id: bid } of queue) {
    try { await buildSiteFor(bid); built++; }
    catch (e) { event('BUILD', 'error', `Build failed: ${e.message}`, bid); update('businesses', bid, { stage: 'build_failed' }); }
  }
  // Businesses with modern websites are not prospects.
  run(`UPDATE businesses SET stage='not_a_fit' WHERE stage='verified' AND website_status='modern'`);
  return { built };
}
