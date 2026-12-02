// WEBZ HTTP server: public site, previews, checkout, Stripe webhooks, customer portal, admin API.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';
import { getDb, get, all, run, insert, update, event, kvSet } from '../db.js';
import { esc, safeEqual, log, id } from '../lib/util.js';
import { renderSite } from '../build/render.js';
import { marketing, claim, simple, partners } from './views/public.js';
import { portal } from './views/portal.js';
import { admin } from './views/admin.js';
import { metrics } from './metrics.js';
import { createCheckout, createPortalSession, stripeConfigured, verifyWebhook } from '../pay/stripe.js';
import { verifyUnsubToken, suppressBusiness } from '../sell/compliance.js';
import { approveOutreach, rejectOutreach } from '../sell/outreach.js';
import { handleStripeEvent, proposeEdit, applyEdit, rollback } from '../orchestrator/lifecycle.js';
import { cycle } from '../orchestrator/autopilot.js';
import { upsertCname } from '../cloud/index.js';

const routes = [];
const on = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler });
};

const send = (res, status, body, type = 'text/html; charset=utf-8', headers = {}) => {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', ...headers });
  res.end(body);
};
const json = (res, obj, status = 200) => send(res, status, JSON.stringify(obj), 'application/json');
const redirect = (res, to) => { res.writeHead(303, { Location: to }); res.end(); };
const notFound = res => send(res, 404, simple('Not found', '<h2>Not found</h2>'));

async function readBody(req, limit = 1_000_000) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('body too large'); chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}
const parseForm = s => Object.fromEntries(new URLSearchParams(s));
async function body(req) {
  const raw = await readBody(req);
  return (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw || '{}') : parseForm(raw);
}

// Simple in-memory rate limiter for public POST endpoints.
const hits = new Map();
function limited(req, key, max = 10, windowMs = 3600_000) {
  const k = `${key}:${req.socket.remoteAddress}`;
  const now = Date.now();
  const arr = (hits.get(k) || []).filter(t => now - t < windowMs);
  arr.push(now); hits.set(k, arr);
  return arr.length > max;
}

const isAdmin = req => config.adminToken && safeEqual(req.headers['x-admin-token'] || '', config.adminToken);
const siteBySlug = slug => get('SELECT * FROM sites WHERE slug=?', slug);
const bizOf = site => get('SELECT * FROM businesses WHERE id=?', site.business_id);

// ---------------- Public ----------------
on('GET', '/', (req, res) => send(res, 200, marketing()));
on('GET', '/healthz', (req, res) => json(res, { ok: true }));
// Caddy on-demand TLS gate: only issue certificates for domains connected to a live customer site.
on('GET', '/api/tls-ask', (req, res, p, url) => {
  const d = String(url.searchParams.get('domain') || '').toLowerCase();
  const ok = !!get(`SELECT 1 FROM sites WHERE status='live' AND custom_domain=?`, d);
  send(res, ok ? 200 : 404, ok ? 'ok' : 'unknown', 'text/plain');
});

on('GET', '/p/:slug', (req, res, { slug }) => {
  const site = siteBySlug(slug);
  if (!site || !['preview', 'live'].includes(site.status)) return notFound(res);
  run('UPDATE sites SET views=views+1 WHERE id=?', site.id);
  if (site.views === 0) event('SELL', 'preview.opened', `Preview opened: ${slug}`, site.business_id);
  send(res, 200, site.html, undefined, { 'X-Robots-Tag': 'noindex' });
});

on('GET', '/claim/:slug', (req, res, { slug }, url) => {
  const site = siteBySlug(slug);
  if (!site) return notFound(res);
  send(res, 200, claim(site, bizOf(site), { stripeReady: stripeConfigured(), ref: url.searchParams.get('ref') || '', msg: url.searchParams.get('msg') || '' }));
});

// Prospect asks for a change before paying: AI edits the preview directly (rate-limited).
on('POST', '/api/claim/:slug/edit', async (req, res, { slug }) => {
  const site = siteBySlug(slug);
  if (!site || site.status !== 'preview') return notFound(res);
  if (limited(req, `edit:${slug}`, 5)) return redirect(res, `/claim/${slug}?msg=${encodeURIComponent('Change limit reached — please try again later.')}`);
  const { instruction = '' } = await body(req);
  const r = await proposeEdit(site.id, String(instruction).slice(0, 500), 'prospect');
  if (r.status === 'previewed') {
    await applyEdit(r.id);
    const fresh = get('SELECT * FROM sites WHERE id=?', site.id);
    const html = renderSite(JSON.parse(fresh.content), bizOf(site), { preview: true, slug, publicUrl: config.publicUrl });
    update('sites', site.id, { html });
  }
  const msg = r.status === 'previewed' ? 'Done — your preview has been updated.' : 'Thanks — our team will apply this change for you.';
  redirect(res, `/claim/${slug}?msg=${encodeURIComponent(msg)}`);
});

on('POST', '/api/checkout/:slug', async (req, res, { slug }) => {
  const site = siteBySlug(slug);
  if (!site) return notFound(res);
  const f = await body(req);
  if (f.authorized !== 'yes') return redirect(res, `/claim/${slug}?msg=${encodeURIComponent('Please confirm you are authorised to act for this business.')}`);
  if (!stripeConfigured()) return send(res, 503, simple('Payments unavailable', '<h2>Payments are not configured yet</h2><p class="muted">Set STRIPE_SECRET_KEY on the server.</p>'));
  try {
    const s = await createCheckout({ plan: f.plan || 'start', site, business: bizOf(site), email: f.email, partnerCode: f.ref });
    event('PAY', 'checkout.started', `Checkout started for ${bizOf(site).name} (${f.plan})`, site.business_id);
    redirect(res, s.url);
  } catch (e) {
    log('checkout', e.message);
    send(res, 502, simple('Checkout error', `<h2>Checkout error</h2><p class="muted">${esc(e.message)}</p>`));
  }
});

on('GET', '/welcome/:slug', (req, res, { slug }) => {
  const site = siteBySlug(slug);
  if (!site) return notFound(res);
  send(res, 200, simple('Welcome to WEBZ', `<h2>Payment received — thank you!</h2><p class="muted">Your website is being published now. Your login link and invoice are on their way to your inbox.</p>`));
});

on('POST', '/api/stripe/webhook', async (req, res) => {
  const raw = await readBody(req);
  let evt;
  try { evt = verifyWebhook(raw, req.headers['stripe-signature']); }
  catch (e) { log('stripe', `webhook rejected: ${e.message}`); return json(res, { error: e.message }, 400); }
  try { await handleStripeEvent(evt); json(res, { received: true }); }
  catch (e) { log('stripe', `handler error: ${e.message}`); event('PAY', 'error', `Webhook ${evt.type}: ${e.message}`); json(res, { error: 'handler' }, 500); }
});

const doUnsub = (bid, token) => {
  if (!verifyUnsubToken(bid, token)) return false;
  const b = get('SELECT * FROM businesses WHERE id=?', bid);
  if (!b) return false;
  suppressBusiness(b, 'unsubscribe');
  update('businesses', b.id, { stage: 'suppressed' });
  run(`UPDATE outreach SET status='skipped', reason='unsubscribed' WHERE business_id=? AND status IN ('awaiting_approval','queued')`, b.id);
  event('SELL', 'unsubscribe', `${b.name} opted out`, b.id);
  return true;
};
on('GET', '/unsubscribe/:bid/:token', (req, res, { bid, token }) => send(res, 200, simple('Unsubscribe',
  `<h2>Stop all messages from WEBZ?</h2><form method="post"><button class="btn" style="margin-top:14px">Yes, unsubscribe</button></form>`)));
on('POST', '/unsubscribe/:bid/:token', (req, res, { bid, token }) =>
  doUnsub(bid, token) ? send(res, 200, simple('Unsubscribed', '<h2>You are unsubscribed.</h2><p class="muted">We will not contact you again, and your preview has been removed.</p>'))
    : send(res, 400, simple('Invalid link', '<h2>This link is invalid.</h2>')));

// Enquiries submitted on hosted customer sites → stored + forwarded.
on('POST', '/api/enquiry/:slug', async (req, res, { slug }) => {
  const site = siteBySlug(slug);
  if (!site || limited(req, `enq:${slug}`, 20)) return notFound(res);
  const f = await body(req);
  if (f.website) return redirect(res, site.live_url || '/'); // honeypot
  insert('tickets', { customer_id: get('SELECT id FROM customers WHERE site_id=?', site.id)?.id, subject: `Website enquiry from ${String(f.name).slice(0, 80)}`,
    body: `${String(f.contact).slice(0, 120)}\n\n${String(f.message || '').slice(0, 4000)}`, status: 'new' });
  event('AI', 'enquiry.received', `New enquiry on ${slug}`, site.business_id);
  send(res, 200, simple('Thank you', '<h2>Thank you — we will be in touch shortly.</h2>'));
});
on('POST', '/api/demo-enquiry/:slug', (req, res) => send(res, 200, simple('Demo', '<h2>This is a website concept preview.</h2><p class="muted">The enquiry form becomes live once the business activates the site.</p>')));

on('GET', '/s/:slug', (req, res, { slug }) => {
  const file = path.join(config.hosting.sitesDir, path.basename(slug), 'index.html');
  if (!fs.existsSync(file)) return notFound(res);
  send(res, 200, fs.readFileSync(file));
});

on('GET', '/partners', (req, res) => send(res, 200, partners()));
on('POST', '/partners', async (req, res) => {
  if (limited(req, 'partner', 5)) return notFound(res);
  const f = await body(req);
  const p = insert('partners', { name: String(f.name).slice(0, 100), email: String(f.email).slice(0, 200), code: id('').slice(0, 8).toUpperCase() });
  event('PARTNER', 'partner.joined', `New partner ${p.name}`);
  send(res, 200, partners(p));
});

// ---------------- Customer portal ----------------
const custByToken = t => get('SELECT * FROM customers WHERE portal_token=?', t);
function portalCtx(c, msg) {
  const site = get('SELECT * FROM sites WHERE id=?', c.site_id);
  return {
    c, site, b: bizOf(site), token: c.portal_token, msg,
    changes: all('SELECT * FROM change_requests WHERE site_id=? ORDER BY created_at DESC LIMIT 30', site.id),
    versions: all('SELECT version, note FROM site_versions WHERE site_id=? ORDER BY version DESC LIMIT 20', site.id),
    payments: all('SELECT * FROM payments WHERE customer_id=? ORDER BY created_at DESC', c.id),
  };
}
on('GET', '/portal/:t', (req, res, { t }, url) => {
  const c = custByToken(t); if (!c) return notFound(res);
  send(res, 200, portal(portalCtx(c, url.searchParams.get('msg'))));
});
on('POST', '/portal/:t/edit', async (req, res, { t }) => {
  const c = custByToken(t); if (!c) return notFound(res);
  if (limited(req, `pedit:${t}`, 30)) return redirect(res, `/portal/${t}?msg=Limit+reached`);
  const { instruction = '' } = await body(req);
  const r = await proposeEdit(c.site_id, String(instruction).slice(0, 800), c.email);
  redirect(res, `/portal/${t}?msg=${encodeURIComponent(r.status === 'previewed' ? 'Preview ready — review and publish below.' : 'Request received — our team will handle it.')}`);
});
on('GET', '/portal/:t/preview/:cid', (req, res, { t, cid }) => {
  const c = custByToken(t); if (!c) return notFound(res);
  const cr = get('SELECT * FROM change_requests WHERE id=? AND site_id=?', cid, c.site_id);
  if (!cr || !cr.result) return notFound(res);
  const site = get('SELECT * FROM sites WHERE id=?', c.site_id);
  send(res, 200, renderSite(JSON.parse(cr.result), bizOf(site), { preview: false, slug: site.slug, publicUrl: config.publicUrl }));
});
on('POST', '/portal/:t/apply/:cid', async (req, res, { t, cid }) => {
  const c = custByToken(t); if (!c) return notFound(res);
  const cr = get('SELECT * FROM change_requests WHERE id=? AND site_id=?', cid, c.site_id);
  if (!cr) return notFound(res);
  try { await applyEdit(cid); redirect(res, `/portal/${t}?msg=Published`); }
  catch (e) { redirect(res, `/portal/${t}?msg=${encodeURIComponent(e.message)}`); }
});
on('POST', '/portal/:t/rollback/:v', async (req, res, { t, v }) => {
  const c = custByToken(t); if (!c) return notFound(res);
  try { await rollback(c.site_id, Number(v)); redirect(res, `/portal/${t}?msg=Restored`); }
  catch (e) { redirect(res, `/portal/${t}?msg=${encodeURIComponent(e.message)}`); }
});
on('POST', '/portal/:t/billing', async (req, res, { t }) => {
  const c = custByToken(t); if (!c) return notFound(res);
  if (!stripeConfigured() || !c.stripe_customer) return redirect(res, `/portal/${t}?msg=Billing+portal+unavailable`);
  const s = await createPortalSession(c.stripe_customer, `${config.publicUrl}/portal/${t}`);
  redirect(res, s.url);
});
on('POST', '/portal/:t/domain', async (req, res, { t }) => {
  const c = custByToken(t); if (!c) return notFound(res);
  const { domain = '' } = await body(req);
  const d = String(domain).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return redirect(res, `/portal/${t}?msg=Invalid+domain`);
  update('sites', c.site_id, { custom_domain: d });
  event('DNS', 'domain.requested', `Domain ${d} requested`, c.site_id);
  let msg = `Point a CNAME record for ${d} to ${config.hosting.baseDomain}. SSL is issued automatically.`;
  if (config.cloudflare.zoneId && d.endsWith(config.hosting.baseDomain)) {
    try { await upsertCname(d, config.hosting.baseDomain); msg = 'Domain connected.'; } catch (e) { msg = e.message; }
  }
  redirect(res, `/portal/${t}?msg=${encodeURIComponent(msg)}`);
});

// ---------------- Admin ----------------
on('GET', '/admin', (req, res) => send(res, 200, admin()));
const adminOnly = h => async (req, res, p, url) => (isAdmin(req) ? h(req, res, p, url) : json(res, { error: 'unauthorized' }, 401));
on('GET', '/api/admin/metrics', adminOnly((req, res) => json(res, metrics())));
on('GET', '/api/admin/business/:id', adminOnly((req, res, { id: bid }) => json(res, {
  business: get('SELECT * FROM businesses WHERE id=?', bid),
  site: get('SELECT id,slug,status,live_url,views FROM sites WHERE business_id=?', bid),
  outreach: all('SELECT channel,status,reason,created_at,sent_at FROM outreach WHERE business_id=? ORDER BY created_at DESC', bid),
})));
on('POST', '/api/admin/approve', adminOnly(async (req, res) => json(res, { results: await approveOutreach((await body(req)).ids || []) })));
on('POST', '/api/admin/reject', adminOnly(async (req, res) => { rejectOutreach((await body(req)).ids || []); json(res, { ok: true }); }));
on('POST', '/api/admin/suppress', adminOnly(async (req, res) => {
  const b = get('SELECT * FROM businesses WHERE id=?', (await body(req)).id);
  if (b) { suppressBusiness(b, 'admin'); update('businesses', b.id, { stage: 'suppressed' }); }
  json(res, { ok: !!b });
}));
on('POST', '/api/admin/pause', adminOnly((req, res) => { kvSet('autopilot.paused', true); event('AIXO', 'paused', 'Autopilot paused by admin'); json(res, { ok: true }); }));
on('POST', '/api/admin/resume', adminOnly((req, res) => { kvSet('autopilot.paused', false); event('AIXO', 'resumed', 'Autopilot resumed by admin'); json(res, { ok: true }); }));
on('POST', '/api/admin/run-cycle', adminOnly(async (req, res) => json(res, await cycle())));

// ---------------- Server ----------------
export function createServer() {
  getDb();
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, config.publicUrl);
    // Customer custom domains: serve the live site straight from disk.
    const host = String(req.headers.host || '').split(':')[0].toLowerCase();
    if (host && host !== new URL(config.publicUrl).hostname && req.method === 'GET' && !url.pathname.startsWith('/api/')) {
      const s = get(`SELECT slug FROM sites WHERE status='live' AND custom_domain=?`, host);
      const file = s && path.join(config.hosting.sitesDir, s.slug, url.pathname === '/robots.txt' ? 'robots.txt' : 'index.html');
      if (file && fs.existsSync(file)) return send(res, 200, fs.readFileSync(file), url.pathname === '/robots.txt' ? 'text/plain' : undefined);
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      try { return await r.handler(req, res, params, url); }
      catch (e) { log('http', `${req.method} ${url.pathname}: ${e.stack || e.message}`); return send(res, 500, simple('Error', '<h2>Something went wrong.</h2>')); }
    }
    notFound(res);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!config.adminToken) log('server', 'WARNING: WEBZ_ADMIN_TOKEN is not set — admin API is disabled.');
  createServer().listen(config.port, () => log('server', `WEBZ listening on ${config.publicUrl} (port ${config.port})`));
}
