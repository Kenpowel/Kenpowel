// AIXO-style autopilot: runs the whole WEBZ pipeline on a schedule, 24/7, with budgets and kill-switches.
import config from '../config.js';
import { event, kvGet, kvSet } from '../db.js';
import { runDiscovery } from '../find/discover.js';
import { runFactory } from '../build/factory.js';
import { runOutreach } from '../sell/outreach.js';
import { monitorLiveSites } from './lifecycle.js';
import { log, sleep } from '../lib/util.js';

export async function cycle() {
  if (kvGet('autopilot.paused', false)) { log('autopilot', 'paused — skipping cycle'); return { paused: true }; }
  const report = {};
  const step = async (name, fn) => {
    try { report[name] = await fn(); }
    catch (e) { report[name] = { error: e.message }; event('AIXO', 'error', `${name} failed: ${e.message}`); }
  };
  if (config.google.placesKey) await step('discovery', () => runDiscovery());
  else report.discovery = { skipped: 'GOOGLE_PLACES_API_KEY not set' };
  await step('factory', () => runFactory());
  await step('outreach', () => runOutreach());
  await step('monitor', () => monitorLiveSites());
  kvSet('autopilot.lastRun', { at: new Date().toISOString(), report });
  event('AIXO', 'cycle.complete', 'Autopilot cycle complete', null, report);
  return report;
}

export async function runForever() {
  log('autopilot', `starting; interval ${config.autopilot.intervalMinutes} min; outreach mode=${config.outreach.mode}; approval=${config.outreach.requireHumanApproval}`);
  for (;;) {
    const r = await cycle();
    log('autopilot', 'cycle', r);
    await sleep(config.autopilot.intervalMinutes * 60_000);
  }
}
