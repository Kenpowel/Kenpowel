// WEBZ SELL: picks the best permitted channel, queues/sends, schedules one polite follow-up.
import config from '../config.js';
import { all, get, insert, update, event } from '../db.js';
import { canContact, unsubUrl } from './compliance.js';
import { composeMessage } from './message.js';
import { sendEmail, emailConfigured } from './email.js';
import { submitContactForm } from './contactForm.js';
import { now } from '../lib/util.js';

function pickChannel(b) {
  if (b.email) return { channel: 'email', target: b.email };
  if (b.contact_form_url && config.outreach.contactFormsEnabled) return { channel: 'contact_form', target: b.contact_form_url };
  return null;
}

export async function deliver(o, b, { submitForm = submitContactForm, mail = sendEmail } = {}) {
  const live = config.outreach.mode === 'live';
  try {
    if (o.channel === 'email') {
      if (!live || !emailConfigured()) {
        update('outreach', o.id, { status: 'dry_run', sent_at: now(), reason: live ? 'smtp_not_configured' : 'dry_run_mode' });
        update('businesses', b.id, { stage: 'contacted' });
        return 'dry_run';
      }
      await mail({ to: o.target, subject: o.subject, text: o.body, unsubscribe: unsubUrl(b.id) });
    } else {
      const r = await submitForm(o.target, {
        name: config.brand.senderName, email: config.smtp.from.match(/<(.+)>/)?.[1] || config.brand.supportEmail,
        phone: config.brand.whatsapp, subject: o.subject, message: o.body,
      }, { dryRun: !live });
      if (!r.ok) { update('outreach', o.id, { status: 'skipped', reason: r.reason }); return 'skipped'; }
      if (r.dryRun) {
        update('outreach', o.id, { status: 'dry_run', sent_at: now(), reason: 'dry_run_mode' });
        update('businesses', b.id, { stage: 'contacted' });
        return 'dry_run';
      }
    }
    update('outreach', o.id, { status: 'sent', sent_at: now() });
    update('businesses', b.id, { stage: 'contacted' });
    event('SELL', 'outreach.sent', `${o.channel} → ${b.name}${o.step ? ' (follow-up)' : ''}`, b.id);
    return 'sent';
  } catch (e) {
    update('outreach', o.id, { status: 'failed', reason: e.message });
    event('SELL', 'error', `Outreach failed for ${b.name}: ${e.message}`, b.id);
    return 'failed';
  }
}

export async function queueOutreach(b, site, step = 0, deps) {
  const gate = canContact(b, { step });
  if (!gate.ok) return { skipped: gate.reason };
  const ch = pickChannel(b);
  if (!ch) { update('businesses', b.id, { stage: 'no_channel' }); return { skipped: 'no_permitted_channel' }; }
  const msg = composeMessage(b, site, { step, channel: ch.channel });
  const o = insert('outreach', {
    business_id: b.id, site_id: site.id, ...ch, ...msg, step,
    status: config.outreach.requireHumanApproval ? 'awaiting_approval' : 'queued',
  });
  if (!config.outreach.requireHumanApproval) return { result: await deliver(o, b, deps) };
  if (step === 0) update('businesses', b.id, { stage: 'approval_pending' });
  event('SELL', 'outreach.awaiting_approval', `Message for ${b.name} awaiting approval`, b.id);
  return { result: 'awaiting_approval' };
}

export async function approveOutreach(ids, deps) {
  const out = [];
  for (const oid of ids) {
    const o = get(`SELECT * FROM outreach WHERE id=? AND status='awaiting_approval'`, oid);
    if (!o) continue;
    const b = get('SELECT * FROM businesses WHERE id=?', o.business_id);
    out.push(await deliver(o, b, deps));
  }
  return out;
}

export function rejectOutreach(ids) {
  for (const oid of ids) {
    const o = get(`SELECT * FROM outreach WHERE id=? AND status='awaiting_approval'`, oid);
    if (!o) continue;
    update('outreach', oid, { status: 'skipped', reason: 'rejected_by_admin' });
    update('businesses', o.business_id, { stage: 'not_a_fit' });
  }
}

export async function runOutreach({ limit = config.outreach.dailyCap, deps } = {}) {
  const stats = { first: 0, followups: 0, skipped: 0 };
  const fresh = all(`SELECT b.*, s.id site_id FROM businesses b JOIN sites s ON s.business_id=b.id
    WHERE b.stage='built' AND s.status='preview' ORDER BY b.score DESC LIMIT ?`, limit);
  for (const row of fresh) {
    const site = get('SELECT * FROM sites WHERE id=?', row.site_id);
    const r = await queueOutreach(row, site, 0, deps);
    r.skipped ? stats.skipped++ : stats.first++;
  }
  // One polite follow-up if there was no reply and the preview was never opened.
  const cutoff = new Date(Date.now() - config.outreach.followUpAfterDays * 864e5).toISOString();
  const due = all(`SELECT b.*, MAX(o.site_id) AS site_id, MAX(o.step) AS last_step FROM outreach o JOIN businesses b ON b.id=o.business_id
    WHERE o.status IN ('sent','dry_run') AND b.stage='contacted' GROUP BY b.id HAVING MAX(o.sent_at) < ?`, cutoff);
  for (const row of due) {
    const site = get('SELECT * FROM sites WHERE id=?', row.site_id);
    if (!site || site.views > 0 || row.last_step >= config.outreach.maxFollowUps) continue;
    const r = await queueOutreach(row, site, row.last_step + 1, deps);
    r.skipped ? stats.skipped++ : stats.followups++;
  }
  event('SELL', 'run.complete', `Outreach run: ${stats.first} new, ${stats.followups} follow-ups, ${stats.skipped} skipped`, null, stats);
  return stats;
}
