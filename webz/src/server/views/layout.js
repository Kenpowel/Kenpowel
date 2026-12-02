// Shared translucent "Intelsity" design language for WEBZ pages.
import { esc } from '../../lib/util.js';

export const CSS = `
:root{--bg:#f4f6fb;--ink:#0b1020;--muted:#5b6478;--glass:rgba(255,255,255,.66);--line:rgba(12,18,38,.09);--p:#4f46e5;--p2:#06b6d4;--ok:#059669;--warn:#d97706;--bad:#dc2626}
@media (prefers-color-scheme:dark){:root{--bg:#070a14;--ink:#e8ecf6;--muted:#9aa3b8;--glass:rgba(20,26,44,.6);--line:rgba(255,255,255,.08)}}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink);line-height:1.55;min-height:100vh}
body:before{content:"";position:fixed;inset:0;z-index:-1;background:radial-gradient(900px 600px at 85% -10%,rgba(79,70,229,.22),transparent 60%),radial-gradient(700px 500px at -10% 110%,rgba(6,182,212,.18),transparent 60%)}
a{color:var(--p)}
.wrap{max-width:1140px;margin:0 auto;padding:0 16px}
.glass{background:var(--glass);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid var(--line);border-radius:20px}
.card{padding:22px}
.btn{display:inline-block;background:linear-gradient(135deg,var(--p),#7c3aed);color:#fff;border:0;border-radius:999px;padding:12px 22px;font-weight:600;font-size:15px;text-decoration:none;cursor:pointer}
.btn.sm{padding:7px 14px;font-size:13px}
.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
.btn.bad{background:var(--bad)}
input,select,textarea{width:100%;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:var(--glass);color:var(--ink);font:inherit}
label{font-size:14px;color:var(--muted);display:block;margin:10px 0 6px}
h1{font-size:clamp(32px,6vw,60px);letter-spacing:-.03em;line-height:1.05}
h2{font-size:clamp(24px,3.6vw,34px);letter-spacing:-.02em;margin-bottom:10px}
h3{font-size:17px;margin-bottom:6px}
.muted{color:var(--muted)}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(230px,1fr))}
.pill{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;background:rgba(79,70,229,.12);color:var(--p)}
.pill.ok{background:rgba(5,150,105,.12);color:var(--ok)}.pill.warn{background:rgba(217,119,6,.14);color:var(--warn)}.pill.bad{background:rgba(220,38,38,.12);color:var(--bad)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.tbl{overflow-x:auto}
.top{position:sticky;top:0;z-index:10;backdrop-filter:blur(16px);background:var(--glass);border-bottom:1px solid var(--line)}
.top .wrap{display:flex;align-items:center;justify-content:space-between;height:62px;gap:12px}
.logo{font-weight:900;letter-spacing:-.04em;font-size:22px;text-decoration:none;color:var(--ink)}
.logo b{background:linear-gradient(135deg,var(--p),var(--p2));-webkit-background-clip:text;background-clip:text;color:transparent}
.price{font-size:34px;font-weight:800;letter-spacing:-.02em}
ul.ticks{list-style:none;display:grid;gap:6px;margin:14px 0}
ul.ticks li:before{content:"✓ ";color:var(--ok);font-weight:700}
`;

export function page({ title, body, head = '', noindex = false }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${noindex ? '<meta name="robots" content="noindex">' : ''}<style>${CSS}</style>${head}</head><body>${body}</body></html>`;
}

export const topbar = (right = '') => `<header class="top"><div class="wrap"><a class="logo" href="/"><b>WEBZ</b>™</a><div>${right}</div></div></header>`;
