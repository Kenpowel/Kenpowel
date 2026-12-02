// Customer self-service portal.
import { esc } from '../../lib/util.js';
import { PLANS, fmt } from '../../pay/plans.js';
import { page, topbar } from './layout.js';

export function portal({ c, site, b, changes, versions, payments, token, msg }) {
  const plan = PLANS[c.plan] || PLANS.start;
  const statusPill = { active: 'ok', past_due: 'warn', cancelled: 'bad' }[c.status] || '';
  return page({
    title: `My website — ${b.name}`, noindex: true,
    body: `${topbar(`<span class="pill ${statusPill}">${esc(c.status)}</span>`)}
<section class="wrap" style="padding:28px 16px;display:grid;gap:16px">
  ${msg ? `<div class="glass card">${esc(msg)}</div>` : ''}
  <div class="grid">
    <div class="glass card"><div class="muted">My website</div><h3><a href="${esc(site.live_url || '#')}" target="_blank">${esc(site.custom_domain || site.live_url || 'Publishing…')}</a></h3></div>
    <div class="glass card"><div class="muted">Plan</div><h3>${esc(plan.name)} · ${fmt(plan.monthly)}/month</h3></div>
    <div class="glass card"><div class="muted">Site views</div><h3>${site.views}</h3></div>
    <div class="glass card"><div class="muted">Version</div><h3>v${site.version}</h3></div>
  </div>

  <div class="glass card">
    <h3>Ask WEBZ AI</h3>
    <p class="muted">Describe a change in plain words (or use the mic). You'll see a preview before it goes live.</p>
    <form method="post" action="/portal/${esc(token)}/edit" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:10px">
      <input id="ins" name="instruction" required maxlength="800" placeholder="Change my phone number to +971 50 123 4567 and add a 'Home visits' service" style="flex:1;min-width:240px">
      <button type="button" class="btn ghost" id="mic" title="Voice">🎙</button>
      <button class="btn">Preview change</button>
    </form>
  </div>

  <div class="glass card tbl"><h3>Change requests</h3><table><tr><th>When</th><th>Request</th><th>Status</th><th></th></tr>
    ${changes.map(x => `<tr><td>${esc(x.created_at.slice(0, 16).replace('T', ' '))}</td><td>${esc(x.instruction)}</td><td><span class="pill">${esc(x.status)}</span></td>
      <td>${x.status === 'previewed' ? `<a class="btn sm ghost" target="_blank" href="/portal/${esc(token)}/preview/${esc(x.id)}">Preview</a> <form style="display:inline" method="post" action="/portal/${esc(token)}/apply/${esc(x.id)}"><button class="btn sm">Publish</button></form>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No changes yet.</td></tr>'}
  </table></div>

  <div class="grid">
    <div class="glass card"><h3>Custom domain</h3>
      <form method="post" action="/portal/${esc(token)}/domain"><input name="domain" placeholder="www.mybusiness.ae" value="${esc(site.custom_domain || '')}">
      <button class="btn sm" style="margin-top:10px">Connect domain</button></form>
      <p class="muted" style="font-size:13px;margin-top:8px">We configure DNS, SSL and CDN automatically once your domain points to us.</p></div>
    <div class="glass card"><h3>Billing</h3><p class="muted">Invoices, card updates and cancellations.</p>
      <form method="post" action="/portal/${esc(token)}/billing"><button class="btn sm" style="margin-top:10px">Open billing portal</button></form>
      <div class="tbl" style="margin-top:10px"><table>${payments.map(p => `<tr><td>${esc(p.created_at.slice(0, 10))}</td><td>${esc(p.kind)}</td><td>${fmt(p.amount || 0, String(p.currency || 'aed').toUpperCase())}</td></tr>`).join('')}</table></div></div>
    <div class="glass card"><h3>Versions & rollback</h3><table>${versions.map(v => `<tr><td>v${v.version}</td><td class="muted">${esc((v.note || '').slice(0, 40))}</td><td>${v.version !== site.version ? `<form method="post" action="/portal/${esc(token)}/rollback/${v.version}"><button class="btn sm ghost">Restore</button></form>` : '<span class="pill ok">current</span>'}</td></tr>`).join('')}</table></div>
  </div>
</section>
<script>
const mic=document.getElementById('mic');const R=window.SpeechRecognition||window.webkitSpeechRecognition;
if(!R)mic.style.display='none';else mic.onclick=()=>{const r=new R();r.lang='en-US';r.onresult=e=>{document.getElementById('ins').value=e.results[0][0].transcript};r.start()};
</script>`,
  });
}
