// Aggregates for the Super Admin dashboards.
import config from '../config.js';
import { all, get, kvGet } from '../db.js';
import { PLANS } from '../pay/plans.js';
import { monthSpendUsd } from '../lib/ai.js';

const count = (sql, ...p) => get(sql, ...p).n;
const daysAgo = d => new Date(Date.now() - d * 864e5).toISOString();

function series(sql, days = 14) {
  const rows = all(sql, daysAgo(days));
  const map = Object.fromEntries(rows.map(r => [r.d, r.v]));
  return Array.from({ length: days }, (_, i) => {
    const d = daysAgo(days - 1 - i).slice(0, 10);
    return [d, map[d] || 0];
  });
}

export function metrics() {
  const custs = all('SELECT * FROM customers ORDER BY created_at DESC');
  const active = custs.filter(c => c.status === 'active');
  const mrr = active.reduce((s, c) => s + (PLANS[c.plan]?.monthly || 0), 0);
  const won = count(`SELECT COUNT(*) n FROM businesses WHERE stage='won'`);
  const contacted = count(`SELECT COUNT(DISTINCT business_id) n FROM outreach WHERE status IN ('sent','dry_run')`);
  const byStatus = Object.fromEntries(all('SELECT website_status k, COUNT(*) n FROM businesses GROUP BY 1').map(r => [r.k, r.n]));
  const pipeline = Object.fromEntries(all('SELECT stage k, COUNT(*) n FROM businesses GROUP BY 1').map(r => [r.k, r.n]));
  const outreachByStatus = Object.fromEntries(all('SELECT status k, COUNT(*) n FROM outreach GROUP BY 1').map(r => [r.k, r.n]));

  return {
    mrr,
    collected: count(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='paid'`),
    collected30: count(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='paid' AND created_at>=?`, daysAgo(30)),
    conversion: contacted ? Math.round((won / contacted) * 1000) / 10 : 0,
    aiSpend: monthSpendUsd(), aiBudget: config.autopilot.monthlyAiBudgetUsd, aiEnabled: config.ai.enabled,
    paused: kvGet('autopilot.paused', false), lastRun: kvGet('autopilot.lastRun'),
    outreachMode: config.outreach.mode, approval: config.outreach.requireHumanApproval, contactForms: config.outreach.contactFormsEnabled,
    hosting: { adapter: config.hosting.adapter, costPerSite: Number(process.env.WEBZ_HOST_COST_AED || 10) },
    counts: {
      businesses: count('SELECT COUNT(*) n FROM businesses'),
      sites: count('SELECT COUNT(*) n FROM sites'),
      live: count(`SELECT COUNT(*) n FROM sites WHERE status='live'`),
      qaFailed: count(`SELECT COUNT(*) n FROM sites WHERE status='qa_failed'`),
      redesigns: count(`SELECT COUNT(*) n FROM sites WHERE kind='redesign'`),
      outreach30: count(`SELECT COUNT(*) n FROM outreach WHERE created_at>=?`, daysAgo(30)),
      suppressed: count('SELECT COUNT(*) n FROM suppression'),
      unsubscribed: count(`SELECT COUNT(*) n FROM businesses WHERE stage='suppressed'`),
    },
    customers: {
      active: active.length,
      past_due: custs.filter(c => c.status === 'past_due').length,
      cancelled: custs.filter(c => c.status === 'cancelled').length,
    },
    byStatus, pipeline, outreachByStatus,
    series: {
      discovered: series(`SELECT substr(created_at,1,10) d, COUNT(*) v FROM businesses WHERE created_at>=? GROUP BY 1`),
      revenue: series(`SELECT substr(created_at,1,10) d, SUM(amount)/100 v FROM payments WHERE status='paid' AND created_at>=? GROUP BY 1`),
    },
    recent: all('SELECT id,name,category,city,website_status,score,stage FROM businesses ORDER BY created_at DESC LIMIT 100'),
    opportunities: all(`SELECT id,name,category,city,website_status,score,stage FROM businesses
      WHERE website_status IN ('none','broken','outdated') ORDER BY score DESC LIMIT 100`),
    sites: all('SELECT s.id,s.slug,s.kind,s.status,s.views,s.live_url,s.custom_domain,s.version,s.created_at,b.name FROM sites s JOIN businesses b ON b.id=s.business_id ORDER BY s.created_at DESC LIMIT 200'),
    outreach: all('SELECT o.id,o.channel,o.target,o.status,o.reason,o.created_at,b.name FROM outreach o JOIN businesses b ON b.id=o.business_id ORDER BY o.created_at DESC LIMIT 100'),
    approvals: all(`SELECT o.id,o.channel,o.target,o.subject,o.body,b.name FROM outreach o JOIN businesses b ON b.id=o.business_id WHERE o.status='awaiting_approval' ORDER BY o.created_at LIMIT 200`),
    customerList: custs.slice(0, 200),
    payments: all('SELECT * FROM payments ORDER BY created_at DESC LIMIT 100'),
    partners: all(`SELECT p.*, (SELECT COUNT(*) FROM events e WHERE e.type='commission.earned' AND json_extract(e.data,'$.partner')=p.code) sales FROM partners p`),
    changes: all('SELECT * FROM change_requests ORDER BY created_at DESC LIMIT 100'),
    events: all('SELECT agent,type,message,created_at FROM events ORDER BY created_at DESC LIMIT 150'),
  };
}
