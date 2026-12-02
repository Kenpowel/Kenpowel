#!/usr/bin/env node
// WEBZ command line: run the autopilot or any single stage.
import fs from 'node:fs';
import path from 'node:path';
import config from './config.js';
import { getDb, get, all } from './db.js';
import { runDiscovery, upsertAndVerify } from './find/discover.js';
import { runFactory, buildSiteFor } from './build/factory.js';
import { runOutreach, approveOutreach } from './sell/outreach.js';
import { cycle, runForever } from './orchestrator/autopilot.js';
import { handleStripeEvent } from './orchestrator/lifecycle.js';
import { metrics } from './server/metrics.js';

const [cmd, ...args] = process.argv.slice(2);
getDb();

const DEMO = [
  { name: 'Al Noor Dental Care', category: 'Dental clinic', city: 'Dubai', country: 'AE', address: 'Al Barsha 1, Dubai', phone: '+971 4 000 0001', rating: 4.7, reviews: 212, email: 'info@alnoor-dental.example' },
  { name: 'Velvet Touch Beauty Salon', category: 'Beauty salon', city: 'Sharjah', country: 'AE', address: 'Al Majaz 2, Sharjah', phone: '+971 6 000 0002', rating: 4.5, reviews: 98, email: 'hello@velvettouch.example' },
  { name: 'Speedline Auto Garage', category: 'Car repair', city: 'Ajman', country: 'AE', address: 'Industrial Area 1, Ajman', phone: '+971 6 000 0003', rating: 4.2, reviews: 64 },
  { name: 'Saffron Grill House', category: 'Restaurant', city: 'Dubai', country: 'AE', address: 'Karama, Dubai', phone: '+971 4 000 0004', rating: 4.4, reviews: 530, email: 'orders@saffrongrill.example' },
];

const commands = {
  async autopilot() { await runForever(); },
  async cycle() { console.log(JSON.stringify(await cycle(), null, 2)); },
  async discover() { console.log(await runDiscovery({ limit: Number(args[0]) || undefined })); },
  async build() { console.log(await runFactory({ limit: Number(args[0]) || undefined })); },
  async outreach() { console.log(await runOutreach()); },
  async 'approve-all'() {
    const ids = all(`SELECT id FROM outreach WHERE status='awaiting_approval'`).map(r => r.id);
    console.log(await approveOutreach(ids));
  },
  // Adds a business by hand (e.g. from a partner referral) and builds its site.
  async add() {
    const [name, category, city, website = '', email = ''] = args;
    if (!name) return console.log('usage: webz add "<name>" "<category>" "<city>" [website] [email]');
    const r = await upsertAndVerify({ source: 'manual', source_id: name + city, name, category, city, country: 'AE', website, email });
    if (r?.id) console.log(await buildSiteFor(r.id).then(s => `${config.publicUrl}/p/${s.slug}`));
  },
  // Offline demo: no API keys needed.
  async 'seed-demo'() {
    for (const [i, d] of DEMO.entries()) {
      await upsertAndVerify({ source: 'demo', source_id: `demo-${i}`, website: '', ...d }, { verify: async () => ({ status: 'none', signals: { reasons: ['no_website_listed'] }, emails: [] }) });
    }
    console.log(await runFactory());
    console.log(await runOutreach());
    for (const s of all('SELECT slug FROM sites')) console.log(`preview: ${config.publicUrl}/p/${s.slug}`);
  },
  // Test-only: simulate a successful Stripe checkout for a preview (refused when outreach is live).
  async 'simulate-payment'() {
    if (config.outreach.mode === 'live') throw new Error('refusing to simulate payments in live mode');
    const site = get('SELECT * FROM sites WHERE slug=?', args[0]);
    if (!site) throw new Error('usage: webz simulate-payment <slug> [plan]');
    await handleStripeEvent({ type: 'checkout.session.completed', data: { object: {
      id: 'cs_test_sim', customer: 'cus_sim', subscription: `sub_sim_${site.id}`, amount_total: 60000, currency: 'aed',
      customer_details: { email: 'owner@example.com', name: 'Demo Owner' },
      metadata: { site_id: site.id, business_id: site.business_id, plan: args[1] || 'start' } } } });
    const c = get('SELECT * FROM customers WHERE site_id=?', site.id);
    console.log(`live: ${get('SELECT live_url FROM sites WHERE id=?', site.id).live_url}\nportal: ${config.publicUrl}/portal/${c.portal_token}`);
  },
  async backup() {
    const dir = path.join(config.dataDir, 'backups'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `webz-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    getDb().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    console.log(`backup written: ${file}`);
  },
  async stats() { const m = metrics(); console.log({ mrr: m.mrr / 100, counts: m.counts, customers: m.customers, pipeline: m.pipeline }); },
};

const fn = commands[cmd];
if (!fn) {
  console.log(`WEBZ CLI\n\nCommands:\n  ${Object.keys(commands).join('\n  ')}`);
  process.exit(cmd ? 1 : 0);
}
fn().catch(e => { console.error(e.message); process.exit(1); });
