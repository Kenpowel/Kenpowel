// Persistence on Node's built-in SQLite (zero external services for dev/staging).
// The schema is plain SQL and portable to PostgreSQL for production.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import config from './config.js';
import { now, id } from './lib/util.js';

let db;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  source TEXT, source_id TEXT,
  name TEXT NOT NULL, category TEXT, industry TEXT,
  address TEXT, city TEXT, country TEXT,
  phone TEXT, email TEXT, website TEXT, domain TEXT,
  rating REAL, reviews INTEGER, lat REAL, lng REAL,
  website_status TEXT DEFAULT 'unknown',  -- none | broken | outdated | modern | unknown
  website_signals TEXT,                     -- JSON
  contact_form_url TEXT,
  stage TEXT DEFAULT 'discovered',          -- discovered|verified|built|approved_for_outreach|contacted|replied|won|lost|suppressed
  score INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT,
  UNIQUE(source, source_id)
);
CREATE INDEX IF NOT EXISTS idx_biz_stage ON businesses(stage);
CREATE INDEX IF NOT EXISTS idx_biz_domain ON businesses(domain);
CREATE INDEX IF NOT EXISTS idx_biz_phone ON businesses(phone);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  slug TEXT UNIQUE NOT NULL,
  kind TEXT,                 -- new | redesign
  content TEXT,              -- JSON site spec
  html TEXT,
  qa TEXT,                   -- JSON QA report
  status TEXT DEFAULT 'preview',  -- preview | live | archived
  live_url TEXT, custom_domain TEXT,
  version INTEGER DEFAULT 1,
  views INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT
);

CREATE TABLE IF NOT EXISTS site_versions (
  id TEXT PRIMARY KEY, site_id TEXT, version INTEGER, content TEXT, html TEXT, note TEXT, created_at TEXT
);

CREATE TABLE IF NOT EXISTS outreach (
  id TEXT PRIMARY KEY,
  business_id TEXT, site_id TEXT,
  channel TEXT,              -- email | contact_form
  target TEXT,               -- email address or form URL
  subject TEXT, body TEXT,
  status TEXT,               -- queued | dry_run | sent | failed | skipped | awaiting_approval
  reason TEXT,
  step INTEGER DEFAULT 0,    -- 0 = first touch, 1+ = follow-ups
  created_at TEXT, sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_outreach_biz ON outreach(business_id);

CREATE TABLE IF NOT EXISTS suppression (
  value TEXT PRIMARY KEY,    -- email, domain or phone
  reason TEXT, created_at TEXT
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  business_id TEXT, site_id TEXT,
  email TEXT, name TEXT, plan TEXT,
  stripe_customer TEXT, stripe_subscription TEXT,
  status TEXT,               -- pending | active | past_due | cancelled
  portal_token TEXT,
  created_at TEXT, updated_at TEXT
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, customer_id TEXT, kind TEXT, amount INTEGER, currency TEXT,
  stripe_ref TEXT, status TEXT, created_at TEXT
);

CREATE TABLE IF NOT EXISTS change_requests (
  id TEXT PRIMARY KEY, site_id TEXT, requested_by TEXT, instruction TEXT,
  status TEXT,               -- pending | previewed | applied | rejected | failed
  result TEXT, created_at TEXT, updated_at TEXT
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY, customer_id TEXT, subject TEXT, body TEXT, status TEXT, ai_reply TEXT, created_at TEXT
);

CREATE TABLE IF NOT EXISTS partners (
  id TEXT PRIMARY KEY, name TEXT, email TEXT, code TEXT UNIQUE, commission_pct REAL DEFAULT 20, created_at TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, agent TEXT, type TEXT, ref TEXT, message TEXT, data TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);

CREATE TABLE IF NOT EXISTS costs (
  id TEXT PRIMARY KEY, kind TEXT, amount_usd REAL, ref TEXT, created_at TEXT
);

CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
`;

export function getDb(file) {
  if (db) return db;
  const target = file || process.env.WEBZ_DB || path.join(config.dataDir, 'webz.db');
  if (target !== ':memory:') fs.mkdirSync(path.dirname(target), { recursive: true });
  db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  db.exec(SCHEMA);
  return db;
}

export function resetDb() { if (db) db.close(); db = undefined; }

export const all = (sql, ...p) => getDb().prepare(sql).all(...p);
export const get = (sql, ...p) => getDb().prepare(sql).get(...p);
export const run = (sql, ...p) => getDb().prepare(sql).run(...p);

export function insert(table, row) {
  const r = NO_ID.has(table) ? { ...row } : { ...row, id: row.id || id(table.slice(0, 3) + '_') };
  if ('created_at' in r || TABLES_WITH_CREATED.has(table)) r.created_at ??= now();
  const cols = Object.keys(r);
  run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    ...cols.map(c => serialize(r[c])));
  return r;
}

export function update(table, idv, patch) {
  const p = { ...patch };
  if (TABLES_WITH_UPDATED.has(table)) p.updated_at = now();
  const cols = Object.keys(p);
  if (!cols.length) return;
  run(`UPDATE ${table} SET ${cols.map(c => `${c}=?`).join(',')} WHERE id=?`, ...cols.map(c => serialize(p[c])), idv);
}

const NO_ID = new Set(['suppression', 'kv']);
const TABLES_WITH_CREATED = new Set(['businesses', 'sites', 'site_versions', 'outreach', 'suppression', 'customers',
  'payments', 'change_requests', 'tickets', 'partners', 'events', 'costs']);
const TABLES_WITH_UPDATED = new Set(['businesses', 'sites', 'customers', 'change_requests']);

function serialize(v) {
  if (v === undefined) return null;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

export function event(agent, type, message, ref = null, data = null) {
  insert('events', { agent, type, message, ref, data });
}

export function kvGet(k, d = null) { const r = get('SELECT v FROM kv WHERE k=?', k); return r ? JSON.parse(r.v) : d; }
export function kvSet(k, v) { run('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v)); }
