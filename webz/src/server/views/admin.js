// WEBZ COMMAND — Super Admin console with 20 interconnected dashboards.
// Desktop: collapsible sidebar. Mobile: bottom navigation. Data comes from /api/admin/metrics.
import { page } from './layout.js';

export const DASHBOARDS = [
  ['executive', 'Executive Overview', '◎'], ['discovery', 'Lead Discovery', '⌕'], ['missing', 'Missing Websites', '∅'],
  ['factory', 'Website Factory', '⚙'], ['previews', 'Website Previews', '◫'], ['campaigns', 'Sales Campaigns', '✉'],
  ['crm', 'Sales CRM', '☰'], ['approvals', 'Approvals', '✓'], ['deployment', 'Deployment', '⇪'],
  ['hosting', 'Hosting Infrastructure', '▤'], ['gpu', 'AI / GPU Usage', '◈'], ['domains', 'Domain Manager', '⌘'],
  ['customers', 'Customers', '☺'], ['billing', 'Billing', '₿'], ['revenue', 'Revenue', '↗'],
  ['profit', 'Profitability', '%'], ['partners', 'Partner Portal', '⚭'], ['support', 'Support', '?'],
  ['security', 'Security & Backups', '⛨'], ['agents', 'AIXO Agent Command', '⚡'],
];

const ADMIN_CSS = `
.shell{display:grid;grid-template-columns:240px 1fr;min-height:100vh}
.side{position:sticky;top:0;height:100vh;overflow:auto;padding:16px;border-right:1px solid var(--line);background:var(--glass);backdrop-filter:blur(16px)}
.side a{display:flex;gap:10px;align-items:center;padding:8px 10px;border-radius:10px;color:var(--ink);text-decoration:none;font-size:14px}
.side a.on,.side a:hover{background:rgba(79,70,229,.12);color:var(--p)}
.side .ic{width:20px;text-align:center;opacity:.8}
.shell.collapsed{grid-template-columns:64px 1fr}.shell.collapsed .side .tx{display:none}
main{padding:20px;min-width:0}
.kpis{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin:14px 0}
.kpi{padding:16px}.kpi .v{font-size:26px;font-weight:800;letter-spacing:-.02em}.kpi .l{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
.bars{display:flex;align-items:flex-end;gap:6px;height:140px;padding:10px 0}
.bars div{flex:1;background:linear-gradient(180deg,var(--p),var(--p2));border-radius:6px 6px 2px 2px;min-height:2px;position:relative}
.bars div span{position:absolute;bottom:-20px;left:-4px;right:-4px;text-align:center;font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden}
@media (max-width:820px){.bars div:nth-child(odd) span{visibility:hidden}}
.bottom{display:none}
.row-click{cursor:pointer}.row-click:hover{background:rgba(79,70,229,.06)}
dialog{border:0;border-radius:20px;max-width:760px;width:94vw;padding:0;background:var(--bg);color:var(--ink)}
dialog::backdrop{background:rgba(0,0,0,.4);backdrop-filter:blur(4px)}
@media (max-width:820px){.shell,.shell.collapsed{grid-template-columns:1fr}.side{display:none}main{padding:14px 14px 90px}
.bottom{display:flex;position:fixed;bottom:0;left:0;right:0;z-index:20;overflow-x:auto;gap:4px;padding:8px;background:var(--glass);backdrop-filter:blur(16px);border-top:1px solid var(--line)}
.bottom a{flex:0 0 auto;padding:8px 12px;border-radius:12px;font-size:12px;color:var(--ink);text-decoration:none;white-space:nowrap}.bottom a.on{background:rgba(79,70,229,.15);color:var(--p)}}
`;

export function admin() {
  const nav = DASHBOARDS.map(([k, l, i], n) => `<a href="#${k}" data-k="${k}"><span class="ic">${i}</span><span class="tx">${String(n + 1).padStart(2, '0')}. ${l}</span></a>`).join('');
  return page({
    title: 'WEBZ Command', noindex: true, head: `<style>${ADMIN_CSS}</style>`,
    body: `<div class="shell" id="shell">
<aside class="side"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><a class="logo tx" href="#executive" style="font-weight:900"><b style="background:linear-gradient(135deg,#4f46e5,#06b6d4);-webkit-background-clip:text;background-clip:text;color:transparent">WEBZ</b> Command</a><button class="btn sm ghost" onclick="document.getElementById('shell').classList.toggle('collapsed')">⇔</button></div>${nav}</aside>
<main id="main"><p class="muted">Loading…</p></main>
</div>
<nav class="bottom">${DASHBOARDS.map(([k, l]) => `<a href="#${k}" data-k="${k}">${l}</a>`).join('')}</nav>
<dialog id="dlg"><div class="card" id="dlgBody"></div></dialog>
<script>${CLIENT_JS}</script>`,
  });
}

// Client-side renderer (no framework; small and fast on phones).
const CLIENT_JS = `
const T=new URLSearchParams(location.search).get('token')||localStorage.getItem('webzAdmin')||'';
if(T)localStorage.setItem('webzAdmin',T);
const H={'x-admin-token':T,'content-type':'application/json'};
const D=${JSON.stringify(DASHBOARDS)};
let M=null;
const e=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const aed=n=>'AED '+Math.round((n||0)/100).toLocaleString();
const kpi=(l,v)=>'<div class="glass kpi"><div class="l">'+e(l)+'</div><div class="v">'+e(v)+'</div></div>';
const kp=a=>'<div class="kpis">'+a.map(x=>kpi(x[0],x[1])).join('')+'</div>';
const pill=s=>{const c={live:'ok',active:'ok',won:'ok',sent:'ok',preview:'',dry_run:'warn',awaiting_approval:'warn',past_due:'warn',failed:'bad',cancelled:'bad',suppressed:'bad',none:'bad',broken:'bad',outdated:'warn',modern:'ok'}[s]||'';return '<span class="pill '+c+'">'+e(s)+'</span>'};
const tbl=(cols,rows,click)=>'<div class="glass card tbl"><table><tr>'+cols.map(c=>'<th>'+e(c[0])+'</th>').join('')+'</tr>'+(rows.length?rows.map(r=>'<tr class="'+(click?'row-click':'')+'" '+(click?'onclick="'+click(r)+'"':'')+'>'+cols.map(c=>'<td>'+c[1](r)+'</td>').join('')+'</tr>').join(''):'<tr><td class="muted" colspan="'+cols.length+'">Nothing here yet.</td></tr>')+'</table></div>';
const bars=(pts)=>{const mx=Math.max(1,...pts.map(p=>p[1]));return '<div class="glass card"><div class="bars">'+pts.map(p=>'<div title="'+e(p[0])+': '+p[1]+'" style="height:'+(p[1]/mx*100)+'%"><span>'+e(p[0].slice(5))+'</span></div>').join('')+'</div></div>'};
const bizCols=[['Business',r=>'<b>'+e(r.name)+'</b><div class="muted">'+e(r.category||'')+'</div>'],['City',r=>e(r.city)],['Website',r=>pill(r.website_status)],['Score',r=>e(r.score)],['Stage',r=>pill(r.stage)]];
const drill=r=>"openBiz('"+r.id+"')";
async function api(p,o){const r=await fetch(p,{headers:H,...o});if(r.status===401){document.getElementById('main').innerHTML='<div class=\"glass card\"><h3>Admin token required</h3><p class=muted>Open /admin?token=YOUR_TOKEN</p></div>';throw 0}return r.json()}
async function openBiz(id){const d=await api('/api/admin/business/'+id);const b=d.business;
document.getElementById('dlgBody').innerHTML='<h2>'+e(b.name)+'</h2><p class=muted>'+e(b.address)+'</p>'+kp([['Website',b.website_status],['Score',b.score],['Rating',b.rating??'–'],['Stage',b.stage]])+
(d.site?'<p><a class="btn sm" target=_blank href="/p/'+e(d.site.slug)+'">Open preview</a> '+(d.site.live_url?'<a class="btn sm ghost" target=_blank href="'+e(d.site.live_url)+'">Live site</a>':'')+'</p>':'')+
'<h3 style="margin-top:14px">Signals</h3><pre style="white-space:pre-wrap;font-size:12px" class=muted>'+e(JSON.stringify(JSON.parse(b.website_signals||'{}'),null,1))+'</pre>'+
'<h3>Outreach</h3>'+tbl([['When',r=>e((r.sent_at||r.created_at||'').slice(0,16))],['Channel',r=>e(r.channel)],['Status',r=>pill(r.status)],['Reason',r=>e(r.reason||'')]],d.outreach)+
'<p style="margin-top:14px"><button class="btn sm bad" onclick="act(\\'suppress\\',{id:\\''+b.id+'\\'})">Suppress / do not contact</button> <button class="btn sm ghost" onclick="dlg.close()">Close</button></p>';
document.getElementById('dlg').showModal()}
async function act(a,body){await api('/api/admin/'+a,{method:'POST',body:JSON.stringify(body||{})});M=null;await load();render()}
const V={
executive:m=>kp([['MRR',aed(m.mrr)],['Active customers',m.customers.active],['Businesses found',m.counts.businesses],['Sites built',m.counts.sites],['Live sites',m.counts.live],['Outreach (30d)',m.counts.outreach30],['Conversion',m.conversion+'%'],['AI spend (month)','$'+m.aiSpend.toFixed(2)]])+'<h3>New businesses / day</h3>'+bars(m.series.discovered)+'<h3 style="margin-top:16px">Autopilot</h3><div class="glass card"><p>Status: '+(m.paused?pill('paused'):pill('active'))+' · Outreach mode: '+pill(m.outreachMode)+' · Approval required: '+e(m.approval)+'</p><p class=muted>Last cycle: '+e(m.lastRun?.at||'never')+'</p><p style="margin-top:10px"><button class="btn sm" onclick="act(\\'run-cycle\\')">Run cycle now</button> '+(m.paused?'<button class="btn sm ghost" onclick="act(\\'resume\\')">Resume</button>':'<button class="btn sm bad" onclick="act(\\'pause\\')">Pause autopilot</button>')+'</p></div>',
discovery:m=>kp(Object.entries(m.byStatus).map(([k,v])=>[k,v]))+tbl(bizCols,m.recent,drill),
missing:m=>'<p class=muted>Verified opportunities: no website, broken, or outdated — ranked by score.</p>'+tbl(bizCols,m.opportunities,drill),
factory:m=>kp([['Built',m.counts.sites],['QA failed',m.counts.qaFailed],['Redesigns',m.counts.redesigns],['New sites',m.counts.sites-m.counts.redesigns]])+tbl([['Site',r=>'<a target=_blank href="/p/'+e(r.slug)+'">'+e(r.slug)+'</a>'],['Kind',r=>e(r.kind)],['Status',r=>pill(r.status)],['Created',r=>e(r.created_at.slice(0,16))]],m.sites),
previews:m=>tbl([['Preview',r=>'<a target=_blank href="/p/'+e(r.slug)+'">/p/'+e(r.slug)+'</a>'],['Views',r=>e(r.views)],['Business',r=>e(r.name)]],m.sites.slice().sort((a,b)=>b.views-a.views)),
campaigns:m=>kp(Object.entries(m.outreachByStatus).map(([k,v])=>[k,v]))+tbl([['To',r=>e(r.name)],['Channel',r=>e(r.channel)],['Target',r=>e(r.target)],['Status',r=>pill(r.status)],['Reason',r=>e(r.reason||'')]],m.outreach),
crm:m=>{const st=['built','approval_pending','contacted','replied','won','lost'];return '<div class="grid">'+st.map(s=>'<div class="glass card"><h3>'+e(s)+' · '+(m.pipeline[s]||0)+'</h3>'+m.recent.filter(r=>r.stage===s).slice(0,8).map(r=>'<div class=row-click onclick="'+drill(r)+'">'+e(r.name)+'</div>').join('')+'</div>').join('')+'</div>'},
approvals:m=>'<p class=muted>Messages wait here while WEBZ_REQUIRE_APPROVAL=true. Approve in bulk to send.</p><p style="margin:10px 0"><button class="btn sm" onclick="act(\\'approve\\',{ids:M.approvals.map(x=>x.id)})">Approve all ('+m.approvals.length+')</button></p>'+tbl([['Business',r=>e(r.name)],['Channel',r=>e(r.channel)+'<div class=muted>'+e(r.target)+'</div>'],['Message',r=>'<details><summary>'+e(r.subject)+'</summary><pre style="white-space:pre-wrap;font-size:12px">'+e(r.body)+'</pre></details>'],['',r=>'<button class="btn sm" onclick="act(\\'approve\\',{ids:[\\''+r.id+'\\']})">Send</button> <button class="btn sm ghost" onclick="act(\\'reject\\',{ids:[\\''+r.id+'\\']})">Reject</button>']],m.approvals),
deployment:m=>tbl([['Site',r=>e(r.slug)],['Status',r=>pill(r.status)],['URL',r=>r.live_url?'<a target=_blank href="'+e(r.live_url)+'">'+e(r.live_url)+'</a>':'–'],['Version',r=>'v'+e(r.version)]],m.sites.filter(s=>s.status!=='preview')),
hosting:m=>kp([['Adapter',m.hosting.adapter],['Live sites',m.counts.live],['Est. cost / site','AED '+m.hosting.costPerSite],['Monthly hosting cost','AED '+(m.counts.live*m.hosting.costPerSite)]])+'<div class="glass card"><p class=muted>Static sites on CPU/NVMe VPS + Cloudflare CDN. GPU is used only for AI generation, on demand.</p></div>',
gpu:m=>kp([['AI spend this month','$'+m.aiSpend.toFixed(2)],['Budget','$'+m.aiBudget],['Budget used',Math.round(m.aiSpend/m.aiBudget*100)+'%'],['AI engine',m.aiEnabled?'Claude':'templates']]),
domains:m=>tbl([['Site',r=>e(r.slug)],['Custom domain',r=>e(r.custom_domain||'–')],['Status',r=>pill(r.status)]],m.sites.filter(s=>s.status==='live'||s.custom_domain)),
customers:m=>kp([['Active',m.customers.active],['Past due',m.customers.past_due],['Cancelled',m.customers.cancelled]])+tbl([['Customer',r=>e(r.name)],['Email',r=>e(r.email)],['Plan',r=>e(r.plan)],['Status',r=>pill(r.status)]],m.customerList),
billing:m=>tbl([['Date',r=>e(r.created_at.slice(0,10))],['Kind',r=>e(r.kind)],['Amount',r=>aed(r.amount)],['Status',r=>pill(r.status)]],m.payments),
revenue:m=>kp([['MRR',aed(m.mrr)],['ARR run-rate',aed(m.mrr*12)],['Collected (all time)',aed(m.collected)],['Collected (30d)',aed(m.collected30)]])+'<h3>Payments / day</h3>'+bars(m.series.revenue),
profit:m=>{const host=m.counts.live*m.hosting.costPerSite*100;const ai=m.aiSpend*367;return kp([['Monthly revenue (MRR)',aed(m.mrr)],['Hosting cost',aed(host)],['AI cost (≈AED)',aed(ai)],['Contribution',aed(m.mrr-host-ai)]])+CALC},
partners:m=>tbl([['Partner',r=>e(r.name)],['Code',r=>e(r.code)],['Commission',r=>e(r.commission_pct)+'%'],['Sales',r=>e(r.sales)]],m.partners),
support:m=>tbl([['When',r=>e(r.created_at.slice(0,16))],['Change request',r=>e(r.instruction)],['Status',r=>pill(r.status)]],m.changes),
security:m=>kp([['Suppression list',m.counts.suppressed],['Unsubscribes',m.counts.unsubscribed],['Contact forms',m.contactForms?'enabled':'disabled'],['Outreach mode',m.outreachMode]])+'<div class="glass card"><p>Backups: run <code>npm run cli backup</code> (cron) — SQLite online backup to WEBZ_DATA_DIR/backups; ship off-site with Restic.</p></div>',
agents:m=>tbl([['Time',r=>e(r.created_at.slice(11,19))],['Agent',r=>'<span class=pill>'+e(r.agent)+'</span>'],['Event',r=>e(r.message)]],m.events),
};
const CALC='<div class="glass card" style="margin-top:14px"><h3>Profitability calculator</h3><div class="grid"><div><label>Active hosting customers</label><input id=c1 type=number value=1000></div><div><label>New websites / month</label><input id=c2 type=number value=100></div><div><label>Hosting cost / site (AED)</label><input id=c3 type=number value=10></div><div><label>Acquisition cost / new site (AED)</label><input id=c4 type=number value=100></div></div><div id=cout class=kpis></div></div>';
function calc(){const g=i=>+document.getElementById(i)?.value||0;if(!document.getElementById('cout'))return;const h=g('c1')*100,s=g('c2')*500,hc=g('c1')*g('c3'),ac=g('c2')*g('c4');document.getElementById('cout').innerHTML=kpi('Hosting revenue','AED '+h.toLocaleString())+kpi('Website revenue','AED '+s.toLocaleString())+kpi('Direct costs','AED '+(hc+ac).toLocaleString())+kpi('Contribution','AED '+(h+s-hc-ac).toLocaleString())}
async function load(){M=M||await api('/api/admin/metrics')}
function render(){const k=(location.hash||'#executive').slice(1);const d=D.find(x=>x[0]===k)||D[0];
document.querySelectorAll('[data-k]').forEach(a=>a.classList.toggle('on',a.dataset.k===d[0]));
document.getElementById('main').innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h2>'+(D.indexOf(d)+1)+'. '+e(d[1])+'</h2><button class="btn sm ghost" onclick="M=null;load().then(render)">↻ Refresh</button></div>'+V[d[0]](M);
document.querySelectorAll('#main input[type=number]').forEach(i=>i.oninput=calc);calc()}
window.onhashchange=render;load().then(render);setInterval(()=>{M=null;load().then(()=>{if(!document.querySelector('dialog[open]')&&!document.activeElement.matches('input'))render()})},30000);
`;
