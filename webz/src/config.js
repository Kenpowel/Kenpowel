// Central configuration. Every value can be overridden by environment variables (.env supported).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dependency).
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = (k, d) => (process.env[k] ?? d);
const num = (k, d) => Number(process.env[k] ?? d);
const bool = (k, d) => {
  const v = process.env[k];
  return v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
};

export const config = {
  root: ROOT,
  dataDir: env('WEBZ_DATA_DIR', path.join(ROOT, 'data')),
  publicUrl: env('WEBZ_PUBLIC_URL', 'http://localhost:8080').replace(/\/$/, ''),
  port: num('PORT', 8080),
  adminToken: env('WEBZ_ADMIN_TOKEN', ''),
  secret: env('WEBZ_SECRET', 'dev-only-change-me'),

  brand: {
    name: 'WEBZ',
    company: env('WEBZ_COMPANY', 'Intelsity'),
    tagline: 'Discover. Design. Deliver. Automatically.',
    senderName: env('WEBZ_SENDER_NAME', 'WEBZ by Intelsity'),
    postalAddress: env('WEBZ_POSTAL_ADDRESS', 'Intelsity, Dubai, United Arab Emirates'),
    supportEmail: env('WEBZ_SUPPORT_EMAIL', 'hello@example.com'),
    whatsapp: env('WEBZ_WHATSAPP', ''),
    currency: env('WEBZ_CURRENCY', 'aed'),
  },

  // ---- Discovery ----
  google: { placesKey: env('GOOGLE_PLACES_API_KEY', '') },
  discovery: {
    // "query|location" pairs, comma-separated. e.g. "dentist|Dubai,salon|Sharjah"
    targets: env('WEBZ_TARGETS', 'dental clinic|Dubai,beauty salon|Dubai,car repair|Sharjah,restaurant|Ajman'),
    perRunLimit: num('WEBZ_DISCOVERY_PER_RUN', 40),
    outdatedYearThreshold: num('WEBZ_OUTDATED_YEAR', 2019),
  },

  // ---- AI ----
  ai: {
    enabled: bool('WEBZ_AI_ENABLED', !!process.env.ANTHROPIC_API_KEY),
    model: env('WEBZ_AI_MODEL', 'claude-opus-5-5'),
    effort: env('WEBZ_AI_EFFORT', 'medium'),
  },

  // ---- Outreach (compliance-gated) ----
  outreach: {
    // "dry-run" logs messages only; "live" actually sends. Default is dry-run.
    mode: env('WEBZ_OUTREACH_MODE', 'dry-run'),
    dailyCap: num('WEBZ_OUTREACH_DAILY_CAP', 50),
    perDomainCooldownDays: num('WEBZ_OUTREACH_COOLDOWN_DAYS', 30),
    maxFollowUps: num('WEBZ_OUTREACH_MAX_FOLLOWUPS', 1),
    followUpAfterDays: num('WEBZ_OUTREACH_FOLLOWUP_DAYS', 5),
    contactFormsEnabled: bool('WEBZ_CONTACT_FORMS_ENABLED', false),
    // Only contact businesses in these ISO country codes (empty = any).
    allowedCountries: env('WEBZ_ALLOWED_COUNTRIES', 'AE').split(',').map(s => s.trim()).filter(Boolean),
    requireHumanApproval: bool('WEBZ_REQUIRE_APPROVAL', true),
  },
  smtp: {
    host: env('SMTP_HOST', ''),
    port: num('SMTP_PORT', 587),
    user: env('SMTP_USER', ''),
    pass: env('SMTP_PASS', ''),
    from: env('SMTP_FROM', 'WEBZ <hello@example.com>'),
  },

  // ---- Payments ----
  stripe: {
    secretKey: env('STRIPE_SECRET_KEY', ''),
    webhookSecret: env('STRIPE_WEBHOOK_SECRET', ''),
  },

  // ---- Hosting / DNS ----
  hosting: {
    adapter: env('WEBZ_HOSTING_ADAPTER', 'local'), // local | cloudflare-pages
    sitesDir: env('WEBZ_SITES_DIR', path.join(ROOT, 'data', 'sites')),
    baseDomain: env('WEBZ_BASE_DOMAIN', 'webz.localhost'),
  },
  cloudflare: {
    apiToken: env('CLOUDFLARE_API_TOKEN', ''),
    accountId: env('CLOUDFLARE_ACCOUNT_ID', ''),
    zoneId: env('CLOUDFLARE_ZONE_ID', ''),
  },

  // ---- Autopilot ----
  autopilot: {
    intervalMinutes: num('WEBZ_AUTOPILOT_INTERVAL_MIN', 30),
    buildPerRun: num('WEBZ_BUILD_PER_RUN', 20),
    monthlyAiBudgetUsd: num('WEBZ_AI_BUDGET_USD', 100),
  },
};

export default config;
