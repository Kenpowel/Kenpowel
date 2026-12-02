// Renders a site spec into a single, self-contained, static HTML page (fast, cheap to host, CDN-friendly).
import { esc } from '../lib/util.js';
import { INDUSTRIES } from './industries.js';

const HEX = /^#[0-9a-f]{6}$/i;
const safeColor = (c, d) => (HEX.test(c || '') ? c : d);

export function renderSite(spec, b, { preview = false, previewOf = null, slug = '', publicUrl = '' } = {}) {
  const ind = INDUSTRIES[b.industry] || INDUSTRIES.general;
  const p = {
    primary: safeColor(spec.palette?.primary, ind.palette[0]),
    surface: safeColor(spec.palette?.surface, ind.palette[1]),
    ink: safeColor(spec.palette?.ink, ind.palette[2]),
  };
  const wa = (b.phone || '').replace(/[^\d]/g, '');
  const mapQ = encodeURIComponent(b.address || `${b.name} ${b.city || ''}`);
  const formAction = preview ? `${publicUrl}/api/demo-enquiry/${esc(slug)}` : `${publicUrl}/api/enquiry/${esc(slug)}`;
  const year = new Date().getFullYear();

  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'LocalBusiness', name: b.name,
    address: b.address || undefined, telephone: b.phone || undefined,
    ...(b.rating && b.reviews ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: b.rating, reviewCount: b.reviews } } : {}),
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.seoTitle)}</title>
<meta name="description" content="${esc(spec.seoDescription)}">
${preview ? '<meta name="robots" content="noindex, nofollow">' : ''}
<meta property="og:title" content="${esc(spec.seoTitle)}">
<meta property="og:description" content="${esc(spec.seoDescription)}">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
:root{--p:${p.primary};--s:${p.surface};--ink:${p.ink};--muted:color-mix(in srgb,var(--ink) 65%,white);--glass:rgba(255,255,255,.62);--line:rgba(15,23,42,.08)}
*{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Arabic",sans-serif;color:var(--ink);background:var(--s);line-height:1.6}
a{color:inherit}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.demo{position:sticky;top:0;z-index:50;background:#0f172a;color:#fff;font-size:14px;text-align:center;padding:10px 16px}
.demo a{color:#7dd3fc;font-weight:600}
header.nav{position:sticky;top:${preview ? '42px' : '0'};z-index:40;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);background:var(--glass);border-bottom:1px solid var(--line)}
.nav .wrap{display:flex;align-items:center;justify-content:space-between;height:64px;gap:16px}
.logo{font-weight:800;font-size:20px;letter-spacing:-.02em;text-decoration:none;display:flex;gap:8px;align-items:center}
.logo span{display:inline-grid;place-items:center;width:34px;height:34px;border-radius:10px;background:var(--p);color:#fff;font-size:16px}
.nav nav{display:flex;gap:22px;font-size:15px}
.nav nav a{text-decoration:none;opacity:.8}
.btn{display:inline-block;background:var(--p);color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;border:0;cursor:pointer;font-size:15px}
.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
.hero{position:relative;overflow:hidden;padding:96px 0 72px}
.hero:before{content:"";position:absolute;inset:-30% -10% auto auto;width:620px;height:620px;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--p) 35%,transparent),transparent 70%);filter:blur(10px)}
.hero h1{font-size:clamp(34px,6vw,60px);line-height:1.05;letter-spacing:-.03em;max-width:16ch;position:relative}
.hero p{font-size:clamp(17px,2.2vw,20px);color:var(--muted);max-width:56ch;margin:20px 0 32px;position:relative}
.hero .ctas{display:flex;gap:12px;flex-wrap:wrap;position:relative}
.badge{display:inline-flex;gap:8px;align-items:center;background:var(--glass);border:1px solid var(--line);padding:6px 14px;border-radius:999px;font-size:14px;margin-bottom:22px;position:relative}
section{padding:72px 0}
h2{font-size:clamp(26px,4vw,38px);letter-spacing:-.02em;margin-bottom:12px}
.lead{color:var(--muted);max-width:60ch;margin-bottom:36px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px}
.card{background:var(--glass);backdrop-filter:blur(10px);border:1px solid var(--line);border-radius:20px;padding:26px;box-shadow:0 10px 30px -18px rgba(15,23,42,.35)}
.card h3{font-size:18px;margin-bottom:6px}
.card p{color:var(--muted);font-size:15px}
.hl{display:flex;flex-wrap:wrap;gap:10px}
.hl li{list-style:none;background:#fff;border:1px solid var(--line);border-radius:999px;padding:10px 18px;font-weight:500}
.split{display:grid;grid-template-columns:1.1fr .9fr;gap:36px;align-items:start}
details{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px 20px;margin-bottom:10px}
summary{font-weight:600;cursor:pointer}
details p{margin-top:8px;color:var(--muted)}
form{display:grid;gap:12px}
input,textarea{width:100%;padding:13px 15px;border-radius:12px;border:1px solid var(--line);font:inherit;background:#fff}
textarea{min-height:120px}
.map{border:0;width:100%;height:280px;border-radius:20px}
footer{padding:40px 0;border-top:1px solid var(--line);color:var(--muted);font-size:14px}
.wa{position:fixed;right:18px;bottom:18px;z-index:60;width:58px;height:58px;border-radius:50%;background:#25d366;display:grid;place-items:center;box-shadow:0 10px 25px rgba(0,0,0,.25);color:#fff;font-size:28px;text-decoration:none}
@media (max-width:760px){.nav nav{display:none}.split{grid-template-columns:1fr}.hero{padding:64px 0 48px}}
</style>
</head>
<body>
${preview ? `<div class="demo">Free website concept for <strong>${esc(b.name)}</strong> by WEBZ — not affiliated with or endorsed by ${esc(b.name)}. <a href="${publicUrl}/claim/${esc(slug)}">Make it yours →</a></div>` : ''}
<header class="nav"><div class="wrap">
  <a class="logo" href="#top"><span>${ind.icon}</span>${esc(spec.businessName)}</a>
  <nav><a href="#services">Services</a><a href="#about">About</a><a href="#faq">FAQ</a><a href="#contact">Contact</a></nav>
  <a class="btn" href="#contact">${esc(spec.cta)}</a>
</div></header>

<main id="top">
<section class="hero"><div class="wrap">
  ${b.rating ? `<div class="badge">★ ${Number(b.rating).toFixed(1)} · ${esc(b.reviews)} Google reviews</div>` : `<div class="badge">${esc(ind.label)}${b.city ? ' · ' + esc(b.city) : ''}</div>`}
  <h1>${esc(spec.headline)}</h1>
  <p>${esc(spec.subheadline)}</p>
  <div class="ctas">
    <a class="btn" href="#contact">${esc(spec.cta)}</a>
    ${b.phone ? `<a class="btn ghost" href="tel:${esc(b.phone)}">Call ${esc(b.phone)}</a>` : ''}
  </div>
</div></section>

<section id="services"><div class="wrap">
  <h2>Services</h2><p class="lead">What we can help you with.</p>
  <div class="grid">${spec.services.map(s => `<div class="card"><h3>${esc(s.title)}</h3><p>${esc(s.description)}</p></div>`).join('')}</div>
</div></section>

<section id="about"><div class="wrap split">
  <div><h2>About ${esc(spec.businessName)}</h2><p class="lead">${esc(spec.about)}</p>
    <ul class="hl">${spec.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul>
    <p style="margin-top:22px;color:var(--muted)">${esc(spec.testimonialsNote)}</p></div>
  <iframe class="map" loading="lazy" title="Map" src="https://maps.google.com/maps?q=${mapQ}&output=embed"></iframe>
</div></section>

<section id="faq"><div class="wrap">
  <h2>Frequently asked questions</h2>
  ${spec.faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}
</div></section>

<section id="contact"><div class="wrap split">
  <div><h2>${esc(spec.cta)}</h2><p class="lead">Send us a message and we will get back to you shortly.</p>
    ${b.address ? `<p><strong>Address:</strong> ${esc(b.address)}</p>` : ''}
    ${b.phone ? `<p><strong>Phone:</strong> <a href="tel:${esc(b.phone)}">${esc(b.phone)}</a></p>` : ''}
  </div>
  <form class="card" method="post" action="${formAction}">
    <input name="name" placeholder="Your name" required aria-label="Your name">
    <input name="contact" placeholder="Phone or email" required aria-label="Phone or email">
    <textarea name="message" placeholder="How can we help?" aria-label="Message"></textarea>
    <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
    <button class="btn" type="submit">Send enquiry</button>
  </form>
</div></section>
</main>

<footer><div class="wrap">© ${year} ${esc(spec.businessName)}${b.address ? ' · ' + esc(b.address) : ''}${preview ? '' : ' · Website by WEBZ'}</div></footer>
${wa ? `<a class="wa" href="https://wa.me/${wa}" aria-label="WhatsApp">✆</a>` : ''}
</body>
</html>`;
}
