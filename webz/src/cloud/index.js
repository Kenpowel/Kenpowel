// WEBZ CLOUD - provider-independent hosting adapters.
// Customer sites are static HTML, so they are hosted on cheap CPU/static infrastructure — never on GPUs.
//   local            : writes to WEBZ_SITES_DIR, served by Caddy/Traefik/Nginx on a Contabo/Hetzner/OVH VPS (or by this app).
//   cloudflare-pages : deploys each site as a Cloudflare Pages project via Direct Upload (wrangler).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import config from '../config.js';

const exec = promisify(execFile);

const adapters = {
  local: {
    async deploy({ slug, html }) {
      const dir = path.join(config.hosting.sitesDir, slug);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.html'), html);
      fs.writeFileSync(path.join(dir, 'robots.txt'), 'User-agent: *\nAllow: /\n');
      const host = `${slug}.${config.hosting.baseDomain}`;
      // In development there is no wildcard DNS, so the app serves sites under /s/<slug>/.
      const url = config.hosting.baseDomain.endsWith('localhost') ? `${config.publicUrl}/s/${slug}/` : `https://${host}/`;
      return { url, host };
    },
    async remove({ slug }) {
      const dir = path.join(config.hosting.sitesDir, slug);
      if (fs.existsSync(path.join(dir, 'index.html'))) fs.renameSync(path.join(dir, 'index.html'), path.join(dir, 'index.suspended.html'));
    },
  },

  'cloudflare-pages': {
    async deploy({ slug, html }) {
      const { apiToken, accountId } = config.cloudflare;
      if (!apiToken || !accountId) throw new Error('CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set');
      const dir = path.join(config.hosting.sitesDir, slug);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.html'), html);
      const project = `webz-${slug}`.slice(0, 58);
      const env = { ...process.env, CLOUDFLARE_API_TOKEN: apiToken, CLOUDFLARE_ACCOUNT_ID: accountId };
      // Create the project if needed (idempotent), then deploy.
      await exec('npx', ['--yes', 'wrangler@3', 'pages', 'project', 'create', project, '--production-branch', 'main'], { env }).catch(() => {});
      await exec('npx', ['--yes', 'wrangler@3', 'pages', 'deploy', dir, '--project-name', project, '--branch', 'main'], { env, timeout: 180000 });
      return { url: `https://${project}.pages.dev/`, host: `${project}.pages.dev`, project };
    },
    async remove({ slug }) {
      // Suspension keeps the project but replaces content with a notice.
      return adapters['cloudflare-pages'].deploy({ slug, html: suspendedPage() });
    },
  },
};

export function suspendedPage() {
  return '<!doctype html><meta name="viewport" content="width=device-width"><title>Temporarily unavailable</title><body style="font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0"><p>This website is temporarily unavailable.</p></body>';
}

export function hosting(name = config.hosting.adapter) {
  const a = adapters[name];
  if (!a) throw new Error(`Unknown hosting adapter "${name}"`);
  return a;
}

// Cloudflare DNS for customer custom domains (CNAME to the hosting target). Proxied = free SSL + CDN.
export async function upsertCname(hostname, target, { fetchImpl = fetch } = {}) {
  const { apiToken, zoneId } = config.cloudflare;
  if (!apiToken || !zoneId) throw new Error('Cloudflare DNS not configured');
  const base = `https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records`;
  const h = { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' };
  const existing = await (await fetchImpl(`${base}?type=CNAME&name=${encodeURIComponent(hostname)}`, { headers: h })).json();
  const body = JSON.stringify({ type: 'CNAME', name: hostname, content: target, proxied: true, ttl: 1 });
  const rec = existing.result?.[0];
  const res = await fetchImpl(rec ? `${base}/${rec.id}` : base, { method: rec ? 'PUT' : 'POST', headers: h, body });
  const json = await res.json();
  if (!json.success) throw new Error(`Cloudflare DNS error: ${JSON.stringify(json.errors)}`);
  return json.result;
}
