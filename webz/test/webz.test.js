// End-to-end and unit tests. Run: npm test  (no network, no API keys required)
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webz-test-'));
process.env.WEBZ_DB = ':memory:';
process.env.WEBZ_DATA_DIR = tmp;
process.env.WEBZ_SITES_DIR = path.join(tmp, 'sites');
process.env.WEBZ_AI_ENABLED = 'false';
process.env.WEBZ_OUTREACH_MODE = 'dry-run';
process.env.WEBZ_REQUIRE_APPROVAL = 'false';
process.env.WEBZ_OUTREACH_DAILY_CAP = '3';

const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { analyzeHtml, extractEmails, findContactLinks, hasForm } = await import('../src/find/verify.js');
const { upsertAndVerify, scoreBusiness, parseTargets } = await import('../src/find/discover.js');
const { buildSiteFor } = await import('../src/build/factory.js');
const { staticQa } = await import('../src/build/qa.js');
const { robotsTxtAllows, canContact, suppressBusiness, unsubToken, verifyUnsubToken } = await import('../src/sell/compliance.js');
const { mapFields } = await import('../src/sell/contactForm.js');
const { runOutreach } = await import('../src/sell/outreach.js');
const { verifyWebhook, checkoutParams, formEncode } = await import('../src/pay/stripe.js');
const { handleStripeEvent, rollback } = await import('../src/orchestrator/lifecycle.js');
const { normalizePlace } = await import('../src/find/places.js');
const { detectIndustry } = await import('../src/build/industries.js');
const db = await import('../src/db.js');

const noSite = async () => ({ status: 'none', signals: { reasons: ['no_website_listed'] }, emails: [] });
let n = 0;
const biz = (extra = {}) => ({ source: 'test', source_id: `t${n++}`, name: `Test Biz ${n}`, category: 'Dental clinic',
  city: 'Dubai', country: 'AE', phone: `+9714000${String(n).padStart(4, '0')}`, rating: 4.6, reviews: 120, email: `info${n}@biz${n}.example`, ...extra });

test('classifies outdated, modern, broken and parked sites', () => {
  const old = '<html><head><title>Old</title></head><body><table><tr><td>a</td></tr></table>' + 'word '.repeat(80) + '© 2014 Old Co <font>x</font></body></html>';
  assert.equal(analyzeHtml(old, { finalUrl: 'http://old.example' }).status, 'outdated');
  const modern = '<html><head><meta name="viewport" content="width=device-width"><meta name="description" content="Great"><title>M</title></head><body><main>' + 'word '.repeat(80) + `© ${new Date().getFullYear()}</main></body></html>`;
  assert.equal(analyzeHtml(modern, { finalUrl: 'https://m.example' }).status, 'modern');
  assert.equal(analyzeHtml('', { status: 0 }).status, 'broken');
  assert.equal(analyzeHtml('This domain is for sale ' + 'x '.repeat(50), { finalUrl: 'https://p.example' }).status, 'broken');
});

test('extracts business emails and contact pages, ignores junk', () => {
  const html = '<a href="mailto:info@acme.ae">mail</a> owner@gmail.com logo@2x.png noreply@acme.ae <a href="/contact-us">Contact</a><form><input type="email"><textarea></textarea></form>';
  assert.deepEqual(extractEmails(html, 'acme.ae'), ['info@acme.ae', 'owner@gmail.com']);
  assert.deepEqual(findContactLinks(html, 'https://acme.ae/'), ['https://acme.ae/contact-us']);
  assert.ok(hasForm(html));
});

test('places normalisation, targets parsing and industry detection', () => {
  const p = normalizePlace({ id: 'x', displayName: { text: 'Smile Co' }, addressComponents: [{ types: ['country'], shortText: 'AE' }, { types: ['locality'], longText: 'Dubai' }], businessStatus: 'OPERATIONAL' }, 'dentist');
  assert.equal(p.country, 'AE'); assert.equal(p.city, 'Dubai'); assert.equal(p.operational, true);
  assert.deepEqual(parseTargets('dentist|Dubai, salon|Sharjah'), [{ query: 'dentist', location: 'Dubai' }, { query: 'salon', location: 'Sharjah' }]);
  assert.equal(detectIndustry('Hair salon'), 'beauty');
  assert.equal(detectIndustry('Something odd'), 'general');
});

test('scores no-website businesses above modern ones', () => {
  assert.ok(scoreBusiness({ website_status: 'none', reviews: 100, rating: 4.5, email: 'a@b.c' }) > scoreBusiness({ website_status: 'modern', reviews: 100, rating: 4.5, email: 'a@b.c' }));
});

test('robots.txt parsing', () => {
  const txt = 'User-agent: *\nDisallow: /contact\n\nUser-agent: Googlebot\nDisallow: /';
  assert.equal(robotsTxtAllows(txt, '/contact-us'), false);
  assert.equal(robotsTxtAllows(txt, '/about'), true);
});

test('contact form field mapping', () => {
  const m = mapFields([
    { idx: 0, tag: 'input', type: 'text', name: 'your-name', id: '', placeholder: 'Name', label: '' },
    { idx: 1, tag: 'input', type: 'email', name: 'your-email', id: '', placeholder: '', label: '' },
    { idx: 2, tag: 'input', type: 'text', name: 'subject', id: '', placeholder: '', label: '' },
    { idx: 3, tag: 'textarea', type: '', name: 'your-message', id: '', placeholder: '', label: '' },
  ]);
  assert.equal(m.name.idx, 0); assert.equal(m.email.idx, 1); assert.equal(m.subject.idx, 2); assert.equal(m.message.idx, 3);
});

test('discovery dedupes and factory builds a QA-passing preview', async () => {
  const raw = biz();
  const a = await upsertAndVerify(raw, { verify: noSite });
  const b = await upsertAndVerify({ ...raw, source_id: 'other-id' }, { verify: noSite }); // same phone → duplicate
  assert.ok(b.duplicate);
  const site = await buildSiteFor(a.id);
  assert.equal(site.status, 'preview');
  assert.ok(staticQa(site.html).passed);
  assert.match(site.html, /noindex/);
  assert.match(site.html, /not affiliated/);
});

test('outreach: dry-run, cooldown, daily cap, suppression and follow-up limits', async () => {
  for (let i = 0; i < 4; i++) { const r = await upsertAndVerify(biz(), { verify: noSite }); await buildSiteFor(r.id); }
  const stats = await runOutreach();
  assert.equal(stats.first, 3);                       // capped at WEBZ_OUTREACH_DAILY_CAP=3
  const sent = db.all(`SELECT * FROM outreach WHERE status='dry_run'`);
  assert.equal(sent.length, 3);
  assert.match(sent[0].body, /unsubscribe\//);         // opt-out link in every message
  const contacted = db.get('SELECT * FROM businesses WHERE id=?', sent[0].business_id);
  assert.equal(canContact(contacted).ok, false);       // never double-contacted
  const fresh = db.get(`SELECT * FROM businesses WHERE stage='built' LIMIT 1`);
  suppressBusiness(fresh);
  assert.equal(canContact(fresh).reason, 'suppressed');
});

test('unsubscribe tokens are verifiable and unforgeable', () => {
  const t = unsubToken('biz_1');
  assert.ok(verifyUnsubToken('biz_1', t));
  assert.ok(!verifyUnsubToken('biz_2', t));
});

test('stripe: checkout has setup fee + subscription; webhook signatures verified', () => {
  const p = checkoutParams({ plan: 'start', addons: ['seo'], site: { id: 's1', slug: 'x' }, business: { id: 'b1' }, email: 'a@b.c' });
  assert.equal(p.mode, 'subscription');
  assert.equal(p.line_items[0].price_data.unit_amount, 10000);
  assert.equal(p.line_items[1].price_data.unit_amount, 50000);
  assert.equal(p.line_items[2].price_data.recurring.interval, 'month');
  assert.equal(formEncode({ a: { b: [1] } }).toString(), 'a%5Bb%5D%5B0%5D=1');
  const secret = 'whsec_test', body = '{"type":"x"}', t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  assert.equal(verifyWebhook(body, `t=${t},v1=${sig}`, secret).type, 'x');
  assert.throws(() => verifyWebhook(body, `t=${t},v1=${'0'.repeat(64)}`, secret));
  assert.throws(() => verifyWebhook(body, `t=${t - 1000},v1=${sig}`, secret));
});

test('payment → site goes live → renewal/dunning → cancellation suspends', async () => {
  const r = await upsertAndVerify(biz(), { verify: noSite });
  const site = await buildSiteFor(r.id);
  const evt = { type: 'checkout.session.completed', data: { object: { id: 'cs_1', customer: 'cus_1', subscription: 'sub_1', amount_total: 60000, currency: 'aed',
    customer_details: { email: 'o@x.example' }, metadata: { site_id: site.id, business_id: r.id, plan: 'start' } } } };
  await handleStripeEvent(evt);
  await handleStripeEvent(evt); // idempotent
  assert.equal(db.all('SELECT * FROM customers WHERE site_id=?', site.id).length, 1);
  const live = db.get('SELECT * FROM sites WHERE id=?', site.id);
  assert.equal(live.status, 'live');
  assert.doesNotMatch(live.html, /noindex/);
  assert.ok(fs.existsSync(path.join(process.env.WEBZ_SITES_DIR, site.slug, 'index.html')));
  await handleStripeEvent({ type: 'invoice.payment_failed', data: { object: { subscription: 'sub_1' } } });
  assert.equal(db.get(`SELECT status FROM customers WHERE stripe_subscription='sub_1'`).status, 'past_due');
  await rollback(site.id, 1);
  assert.equal(db.get('SELECT version FROM sites WHERE id=?', site.id).version, 2);
  await handleStripeEvent({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
  assert.equal(db.get('SELECT status FROM sites WHERE id=?', site.id).status, 'suspended');
});
