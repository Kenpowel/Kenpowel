// Public pages: marketing site, claim/checkout, welcome, unsubscribe, partners.
import config from '../../config.js';
import { PLANS, ADDONS, fmt } from '../../pay/plans.js';
import { esc } from '../../lib/util.js';
import { page, topbar } from './layout.js';

const planCard = (p, slug, featured) => `
<div class="glass card" style="${featured ? 'outline:2px solid var(--p)' : ''}">
  <span class="pill">${esc(p.name)}</span>
  <div class="price" style="margin-top:12px">${fmt(p.setup)}</div>
  <div class="muted">one-time · then <b>${fmt(p.monthly)}/month</b></div>
  <ul class="ticks">${p.features.map(f => `<li>${esc(f)}</li>`).join('')}</ul>
  ${slug ? `<button class="btn" name="plan" value="${p.id}" style="width:100%">Choose ${esc(p.name.replace('WEBZ ', ''))}</button>` : ''}
</div>`;

export function marketing() {
  return page({
    title: 'WEBZ™ — AI Website Factory by Intelsity',
    body: `${topbar('<a class="btn sm ghost" href="/partners">Partners</a>')}
<section class="wrap" style="padding:80px 16px 40px">
  <span class="pill">AI Website Factory · Powered by Intelsity AIXO™</span>
  <h1 style="margin:18px 0;max-width:15ch">Discover. Design. Deliver. Automatically.</h1>
  <p class="muted" style="font-size:20px;max-width:60ch">A professional website for your business — designed by AI, hosted, secured and maintained for you. Approve it, pay online, and go live the same day. No salesperson needed.</p>
  <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:28px"><a class="btn" href="#pricing">See pricing</a><a class="btn ghost" href="#how">How it works</a></div>
</section>
<section id="how" class="wrap" style="padding:40px 16px">
  <h2>How it works</h2>
  <div class="grid" style="margin-top:18px">
    ${[['1. We design', 'Our AI builds a website tailored to your business and industry.'], ['2. You review', 'Preview it, ask for changes in plain words — AI applies them instantly.'], ['3. You pay online', 'Secure checkout. One-time setup + simple monthly hosting.'], ['4. You go live', 'Hosting, SSL, CDN, backups and monitoring — all automatic.']]
      .map(([t, d]) => `<div class="glass card"><h3>${t}</h3><p class="muted">${d}</p></div>`).join('')}
  </div>
</section>
<section id="pricing" class="wrap" style="padding:40px 16px">
  <h2>Pricing</h2><p class="muted">All plans include mobile-friendly design, SSL, managed hosting and maintenance.</p>
  <div class="grid" style="margin-top:18px">${Object.values(PLANS).map((p, i) => planCard(p, null, i === 0)).join('')}</div>
  <h3 style="margin-top:34px">Add-ons</h3>
  <div class="glass card tbl" style="margin-top:10px"><table>${Object.values(ADDONS).map(a => `<tr><td>${esc(a.name)}</td><td style="text-align:right">${fmt(a.monthly)}/month</td></tr>`).join('')}</table></div>
</section>
<footer class="wrap muted" style="padding:40px 16px;font-size:14px">© ${new Date().getFullYear()} ${esc(config.brand.company)} · WEBZ™ · ${esc(config.brand.postalAddress)}</footer>`,
  });
}

export function claim(site, b, { stripeReady, ref = '', msg = '' }) {
  return page({
    title: `Make it yours — ${b.name}`, noindex: true,
    body: `${topbar()}
<section class="wrap" style="padding:40px 16px">
  <span class="pill">Website for ${esc(b.name)}</span>
  <h2 style="margin-top:12px">Make this website yours</h2>
  <p class="muted">Preview: <a href="/p/${esc(site.slug)}" target="_blank">${esc(config.publicUrl)}/p/${esc(site.slug)}</a></p>
  ${msg ? `<div class="glass card" style="margin:16px 0">${esc(msg)}</div>` : ''}
  <div class="glass card" style="margin:20px 0">
    <h3>Want changes first?</h3>
    <form method="post" action="/api/claim/${esc(site.slug)}/edit" style="display:flex;gap:10px;flex-wrap:wrap">
      <input name="instruction" maxlength="500" required placeholder="e.g. Change the headline to 'Family dentistry in Al Barsha' and add Sunday opening hours" style="flex:1;min-width:240px">
      <button class="btn">Ask WEBZ AI</button>
    </form>
  </div>
  <form method="post" action="/api/checkout/${esc(site.slug)}">
    <input type="hidden" name="ref" value="${esc(ref)}">
    <label>Your email (for login, invoices and your website details)</label>
    <input type="email" name="email" required placeholder="you@business.com" style="max-width:420px">
    <label style="margin-top:14px"><input type="checkbox" name="authorized" value="yes" required style="width:auto"> I am authorised to act for ${esc(b.name)} and accept the terms.</label>
    <div class="grid" style="margin-top:18px">${Object.values(PLANS).map((p, i) => planCard(p, site.slug, i === 0)).join('')}</div>
    ${stripeReady ? '' : '<p class="muted" style="margin-top:12px">Payments are not configured on this server yet (STRIPE_SECRET_KEY).</p>'}
  </form>
</section>`,
  });
}

export function simple(title, html) {
  return page({ title, noindex: true, body: `${topbar()}<section class="wrap" style="padding:60px 16px;max-width:720px"><div class="glass card">${html}</div></section>` });
}

export function partners(created = null) {
  return simple('WEBZ Partner Programme', `
  <h2>Become a WEBZ partner</h2>
  <p class="muted">Refer businesses and earn 20% of the first payment. Your link tracks every sale automatically.</p>
  ${created ? `<p style="margin-top:14px">Your partner code: <b>${esc(created.code)}</b><br>Share any preview's claim link with <code>?ref=${esc(created.code)}</code>.</p>` : `
  <form method="post" action="/partners" style="margin-top:16px">
    <label>Name</label><input name="name" required>
    <label>Email</label><input name="email" type="email" required>
    <button class="btn" style="margin-top:14px">Join</button>
  </form>`}`);
}
