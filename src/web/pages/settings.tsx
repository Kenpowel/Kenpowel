import { useEffect, useState } from "react";
import { api, getTransport } from "../api.js";
import type { SettingsData } from "../types.js";
import { ErrorNote, Icon, Loading, ModeTag, Status, platformLabel, useAction, useApi } from "../ui.js";

export const LINKS = {
  website: "https://claude.ai/artifact/5hqCsaPjifyUmRerwLC4mw",
  product: "https://claude.ai/artifact/4aeZtjij9S3p5PhC6zsD2t",
  local: "http://localhost:3456",
  products: "https://intelsity.com/products/pulse7",
};

function Copy({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copyrow">
      <code>{value}</code>
      <button className="btn sm" onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {})}>{done ? "Copied" : "Copy"}</button>
    </div>
  );
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function SettingsPage() {
  const { data, error, loading, reload } = useApi<SettingsData>("/api/settings", undefined, 0);
  const { run, busy } = useAction();
  const brand = data?.brands[0];
  const [form, setForm] = useState({ voice: "", claims: "", banned: "", topics: [] as string[], spend: "0", landing: "" });
  useEffect(() => {
    if (brand) setForm({ voice: brand.voice, claims: brand.allowedClaims.join("\n"), banned: brand.bannedPhrases.join("\n"), topics: brand.approvedReplyTopics, spend: String(brand.spendCapMinor / 100), landing: brand.landingUrl });
  }, [brand?.id, brand?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <ErrorNote error={error} />;
  if (loading || !data || !brand) return <div className="glass card"><Loading rows={8} /></div>;
  const ws = data.workspace;
  const saveBrand = () => run(() => api.patch(`/api/brands/${brand.id}`, { voice: form.voice, allowedClaims: lines(form.claims), bannedPhrases: lines(form.banned), approvedReplyTopics: form.topics, spendCapMinor: Math.round(Number(form.spend) * 100), landingUrl: form.landing }), "Brand rules saved. New content uses them.").then(reload);
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Your settings</div><h1>Everything you need, in one place</h1><p>Links, sign-in, workspace defaults, brand rules, accounts and services. Owners can change workspace defaults; operators can change brand rules.</p></div>
        <span className="livebadge">{getTransport().mode === "browser" ? "Browser demo" : `Server · ${data.flags.storeKind}`}</span>
      </section>

      <div className="settings-grid">
        <section className="glass card stack">
          <div className="card-h"><h2>Your links</h2></div>
          <div className="field"><label>Website</label><Copy value={LINKS.website} /></div>
          <div className="field"><label>Admin product (this app)</label><Copy value={LINKS.product} /></div>
          <div className="field"><label>Local server (on your own computer after <span className="mono">npm run dev</span>)</label><Copy value={LINKS.local} /></div>
          <div className="row"><a className="btn sm" href={LINKS.website} target="_blank" rel="noreferrer"><Icon name="link" size={14} />Open website</a><a className="btn sm" href="#customer">Customer view</a><a className="btn sm" href="#assets">Publishing kit</a></div>
        </section>

        <section className="glass card stack">
          <div className="card-h"><h2>Signed in as</h2></div>
          <dl className="kv">
            <dt>Name</dt><dd>{data.me.name}</dd>
            <dt>Role</dt><dd><Status s={data.me.canAdmin ? "approved" : "info"} label={data.me.role.replace("_", " ")} /></dd>
            <dt>Workspace</dt><dd>{ws.name}</dd>
          </dl>
          <div className="faint" style={{ fontSize: 13 }}>Admin account: <b>Layla Haddad · owner</b>. Switch with the name menu at the top right.</div>
          <div className="stack" style={{ gap: 4 }}>{data.people.map((p) => <div key={p.userId} className="row" style={{ fontSize: 13 }}><span className="avatar" style={{ width: 24, height: 24, fontSize: 10 }}>{p.name.split(" ").map((x) => x[0]).join("")}</span>{p.name}<span className="faint">{p.role.replace("_", " ")}</span></div>)}</div>
        </section>

        <section className="glass card stack">
          <div className="card-h"><h2>Workspace defaults</h2>{!data.me.canAdmin && <span className="faint">Owner only</span>}</div>
          <div className="field"><label htmlFor="ws-mode">Default mode for new campaigns</label>
            <select id="ws-mode" className="input" disabled={!data.me.canAdmin || busy} value={ws.defaultMode} onChange={(e) => run(() => api.patch("/api/workspace", { defaultMode: e.target.value }), "Default mode saved").then(reload)}>
              <option value="manual">Manual: you start every stage</option><option value="assisted">Assisted: agents draft, you approve</option><option value="automated">Automated: agents act within your rules</option>
            </select>
          </div>
          <div className="field"><label htmlFor="ws-fin">Finance approver (payment links)</label>
            <select id="ws-fin" className="input" disabled={!data.me.canAdmin || busy} value={ws.financeApproverUserId ?? ""} onChange={(e) => run(() => api.patch("/api/workspace", { financeApproverUserId: e.target.value || null }), "Finance approver saved").then(reload)}>
              <option value="">Owner only</option>{data.people.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
            </select>
          </div>
          <dl className="kv"><dt>Time zone</dt><dd>{ws.timezone} (stored in UTC)</dd><dt>Live publishing</dt><dd>{data.flags.liveAllowed ? "Allowed on this server" : "Off. Every account stays in dry run or demo."}</dd><dt>AI writer</dt><dd>{data.flags.llmLive ? "Claude (live)" : "Demo text. Add ANTHROPIC_API_KEY on the server for Claude."}</dd></dl>
        </section>

        <section className="glass card stack">
          <div className="card-h"><h2>Services</h2></div>
          <dl className="kv">{Object.entries(data.ports).map(([k, v]) => (<><dt key={k}>{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt><dd key={k + "v"} className="mono" style={{ fontSize: 12 }}>{v}</dd></>))}</dl>
        </section>

        <section className="glass card stack" style={{ gridColumn: "1 / -1" }}>
          <div className="card-h"><h2>Brand rules · {brand.name}</h2><button className="btn primary sm" disabled={busy} onClick={saveBrand}>Save brand rules</button></div>
          <div className="grid g2">
            <div className="field"><label htmlFor="b-voice">Brand voice</label><textarea id="b-voice" className="input" value={form.voice} onChange={(e) => setForm({ ...form, voice: e.target.value })} /></div>
            <div className="field"><label htmlFor="b-land">Landing page for campaign links</label><input id="b-land" className="input" value={form.landing} onChange={(e) => setForm({ ...form, landing: e.target.value })} />
              <label htmlFor="b-spend" style={{ marginTop: 8 }}>Monthly AI spend cap (USD, 0 = none)</label><input id="b-spend" className="input" type="number" min={0} value={form.spend} onChange={(e) => setForm({ ...form, spend: e.target.value })} /></div>
            <div className="field"><label htmlFor="b-claims">Allowed claims (one per line)</label><textarea id="b-claims" className="input" style={{ minHeight: 110 }} value={form.claims} onChange={(e) => setForm({ ...form, claims: e.target.value })} /></div>
            <div className="field"><label htmlFor="b-banned">Banned phrases (one per line)</label><textarea id="b-banned" className="input" style={{ minHeight: 110 }} value={form.banned} onChange={(e) => setForm({ ...form, banned: e.target.value })} /></div>
          </div>
          <fieldset className="row" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="eyebrow" style={{ marginBottom: 6 }}>Topics agents may answer on their own in automated mode</legend>
            {["demo_request", "purchase_intent", "question", "praise", "general"].map((t) => (
              <label key={t} className="row" style={{ fontSize: 13 }}><input type="checkbox" checked={form.topics.includes(t)} onChange={(e) => setForm({ ...form, topics: e.target.checked ? [...form.topics, t] : form.topics.filter((x) => x !== t) })} />{t.replace("_", " ")}</label>
            ))}
          </fieldset>
        </section>

        <section className="glass card stack" style={{ gridColumn: "1 / -1" }}>
          <div className="card-h"><h2>Connected accounts</h2><a className="link" href="#integrations">Manage in Integrations</a></div>
          <div className="tablewrap"><table>
            <thead><tr><th>Platform</th><th>Account</th><th>Mode</th><th>Status</th><th>Live adapter</th></tr></thead>
            <tbody>{data.accounts.filter((a) => a.workspaceId === ws.id).map((a) => <tr key={a.id}><td><strong>{platformLabel(a.platform)}</strong></td><td>@{a.handle}</td><td><ModeTag mode={a.mode} /></td><td><Status s={a.paused ? "paused" : a.status} /></td><td><Status s={a.capability} /></td></tr>)}</tbody>
          </table></div>
        </section>
      </div>
    </>
  );
}
