// Customer lifecycle after the sale: payment -> go-live -> onboarding -> AI edits -> renewals/dunning -> cancellation.
import config from '../config.js';
import { get, all, insert, update, event } from '../db.js';
import { renderSite } from '../build/render.js';
import { staticQa } from '../build/qa.js';
import { SiteSpec } from '../build/content.js';
import { hosting } from '../cloud/index.js';
import { sendEmail, emailConfigured } from '../sell/email.js';
import { aiAvailable, generateStructured } from '../lib/ai.js';
import { id, log } from '../lib/util.js';

async function notify(to, subject, text) {
  if (!to) return;
  if (config.outreach.mode !== 'live' || !emailConfigured()) { log('notify', `(dry-run) to=${to} subject="${subject}"`); return; }
  try { await sendEmail({ to, subject, text }); } catch (e) { log('notify', `email failed: ${e.message}`); }
}

export async function publishSite(siteId) {
  const site = get('SELECT * FROM sites WHERE id=?', siteId);
  const b = get('SELECT * FROM businesses WHERE id=?', site.business_id);
  const spec = JSON.parse(site.content);
  const html = renderSite(spec, b, { preview: false, slug: site.slug, publicUrl: config.publicUrl });
  const qa = staticQa(html);
  if (!qa.passed) throw new Error(`QA failed: ${qa.checks.filter(c => !c.ok).map(c => c.name).join(', ')}`);
  const dep = await hosting().deploy({ slug: site.slug, html });
  update('sites', site.id, { status: 'live', live_url: dep.url, html, qa });
  event('CLOUD', 'site.live', `${b.name} is live at ${dep.url}`, b.id);
  return dep;
}

export async function handleStripeEvent(evt) {
  const o = evt.data?.object || {};
  switch (evt.type) {
    case 'checkout.session.completed': {
      const { site_id, business_id, plan, partner } = o.metadata || {};
      if (!site_id) return;
      if (get('SELECT 1 FROM customers WHERE site_id=? AND stripe_subscription=?', site_id, o.subscription)) return; // idempotent
      const b = get('SELECT * FROM businesses WHERE id=?', business_id);
      const email = o.customer_details?.email || o.customer_email;
      const cust = insert('customers', {
        id: id('cus_'), business_id, site_id, email, name: o.customer_details?.name || b?.name, plan,
        stripe_customer: o.customer, stripe_subscription: o.subscription, status: 'active',
        portal_token: id('ptk_') + id(),
      });
      insert('payments', { customer_id: cust.id, kind: 'checkout', amount: o.amount_total, currency: o.currency, stripe_ref: o.id, status: 'paid' });
      update('businesses', business_id, { stage: 'won' });
      if (partner) event('PARTNER', 'commission.earned', `Partner ${partner} closed ${b?.name}`, cust.id, { partner, amount: o.amount_total });
      event('PAY', 'payment.received', `${b?.name} paid ${(o.amount_total / 100).toFixed(0)} ${String(o.currency).toUpperCase()} (${plan})`, cust.id);
      const dep = await publishSite(site_id);
      await notify(email, `Your website is live — ${b?.name}`,
        `Welcome to WEBZ!\n\nYour website is live: ${dep.url}\n\nManage your site, request changes with AI, and view invoices here:\n${config.publicUrl}/portal/${cust.portal_token}\n\nTo connect your own domain, add it in the portal and we will configure DNS and SSL automatically.\n\n${config.brand.senderName}`);
      return;
    }
    case 'invoice.paid': {
      const c = get('SELECT * FROM customers WHERE stripe_subscription=?', o.subscription);
      if (!c || o.billing_reason === 'subscription_create') return;
      insert('payments', { customer_id: c.id, kind: 'renewal', amount: o.amount_paid, currency: o.currency, stripe_ref: o.id, status: 'paid' });
      if (c.status !== 'active') { update('customers', c.id, { status: 'active' }); await publishSite(c.site_id); }
      return;
    }
    case 'invoice.payment_failed': {
      const c = get('SELECT * FROM customers WHERE stripe_subscription=?', o.subscription);
      if (!c) return;
      update('customers', c.id, { status: 'past_due' });
      event('PAY', 'payment.failed', `Payment failed for customer ${c.name}`, c.id);
      await notify(c.email, 'Payment issue with your WEBZ subscription',
        `We could not process your latest payment. Please update your card here to keep your website online:\n${config.publicUrl}/portal/${c.portal_token}`);
      return;
    }
    case 'customer.subscription.deleted': {
      const c = get('SELECT * FROM customers WHERE stripe_subscription=?', o.id);
      if (!c) return;
      update('customers', c.id, { status: 'cancelled' });
      const site = get('SELECT * FROM sites WHERE id=?', c.site_id);
      await hosting().remove({ slug: site.slug });
      update('sites', site.id, { status: 'suspended' });
      event('PAY', 'subscription.cancelled', `${c.name} cancelled; site suspended`, c.id);
      return;
    }
    default:
  }
}

// ---------- AI-assisted website edits (text or transcribed voice) ----------
const EDIT_SYSTEM = `You edit website content specs for WEBZ customers.
Apply exactly the customer's requested change to the JSON spec and return the full updated spec.
Keep everything else unchanged. Never add facts the customer did not provide.
If the request is unsafe, illegal, or impersonates another business, return the spec unchanged.`;

export async function proposeEdit(siteId, instruction, requestedBy = 'customer') {
  const site = get('SELECT * FROM sites WHERE id=?', siteId);
  const spec = JSON.parse(site.content);
  const cr = insert('change_requests', { site_id: siteId, requested_by: requestedBy, instruction, status: 'pending' });
  if (!aiAvailable()) {
    update('change_requests', cr.id, { status: 'queued_manual', result: { note: 'AI disabled — queued for the support team' } });
    return { id: cr.id, status: 'queued_manual' };
  }
  try {
    const next = await generateStructured({
      system: EDIT_SYSTEM, schema: SiteSpec, ref: siteId,
      prompt: `<current_spec>\n${JSON.stringify(spec, null, 2)}\n</current_spec>\n\n<customer_request>\n${instruction}\n</customer_request>`,
    });
    update('change_requests', cr.id, { status: 'previewed', result: next });
    event('AI', 'edit.previewed', `Change proposed: "${instruction.slice(0, 80)}"`, siteId);
    return { id: cr.id, status: 'previewed', spec: next };
  } catch (e) {
    update('change_requests', cr.id, { status: 'failed', result: { error: e.message } });
    return { id: cr.id, status: 'failed', error: e.message };
  }
}

export async function applyEdit(changeId) {
  const cr = get('SELECT * FROM change_requests WHERE id=?', changeId);
  if (!cr || cr.status !== 'previewed') throw new Error('change is not ready to apply');
  const site = get('SELECT * FROM sites WHERE id=?', cr.site_id);
  const version = site.version + 1;
  insert('site_versions', { site_id: site.id, version, content: cr.result, html: null, note: cr.instruction });
  update('sites', site.id, { content: cr.result, version });
  update('change_requests', cr.id, { status: 'applied' });
  if (site.status === 'live') await publishSite(site.id);
  return { version };
}

export async function rollback(siteId, toVersion) {
  const v = get('SELECT * FROM site_versions WHERE site_id=? AND version=?', siteId, toVersion);
  if (!v) throw new Error('version not found');
  const site = get('SELECT * FROM sites WHERE id=?', siteId);
  update('sites', siteId, { content: v.content, version: site.version + 1 });
  insert('site_versions', { site_id: siteId, version: site.version + 1, content: v.content, note: `rollback to v${toVersion}` });
  if (site.status === 'live') await publishSite(siteId);
}

// ---------- Monitoring & self-healing ----------
export async function monitorLiveSites({ fetchImpl = fetch } = {}) {
  const live = all(`SELECT * FROM sites WHERE status='live'`);
  let healed = 0;
  for (const s of live) {
    let up = false;
    try { const r = await fetchImpl(s.live_url, { signal: AbortSignal.timeout(10000) }); up = r.ok; } catch { up = false; }
    if (!up) {
      event('CLOUD', 'site.down', `Site down: ${s.live_url} — redeploying`, s.id);
      try { await publishSite(s.id); healed++; } catch (e) { event('CLOUD', 'error', `Redeploy failed: ${e.message}`, s.id); }
    }
  }
  return { checked: live.length, healed };
}

