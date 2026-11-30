import { useState } from "react";
import { api } from "../api.js";
import type { Brands, CampaignDetail, CampaignList, IntegrationsData } from "../types.js";
import {
  AGENT_ICON, DemoTag, Empty, ErrorNote, Icon, Loading, ModeTag, Modal, MoneyList, Pager, Status, ago, fmtDur, fmtMoney, fmtNum, fmtTime, useAction, useApi,
} from "../ui.js";

const STATES = ["draft", "researching", "writing", "producing", "awaiting_approval", "scheduled", "publishing", "published", "partially_failed", "failed", "archived"];
const AGENT_NAMES: Record<string, string> = { research: "Research", content: "Content Engine", production: "Production", distribution: "Distribution", engagement: "Engagement", analytics: "Analytics", monetization: "Monetization" };
const AGENT_COLORS: Record<string, string> = { research: "#7C9CFF", content: "#B98CFF", production: "#FF8FB1", distribution: "#FFB86B", engagement: "#5FD3B5", analytics: "#6FC3FF", monetization: "#F5D76E" };

export function CampaignsPage() {
  const [f, setF] = useState<Record<string, string | undefined>>({ page: "1" });
  const [creating, setCreating] = useState(false);
  const brands = useApi<Brands>("/api/brands", undefined, 0);
  const { data, error, loading } = useApi<CampaignList>("/api/campaigns", f, 3000);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v || undefined, page: "1" }));
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Campaigns</div><h1>Every brief, from research to revenue</h1><p>Filter by brand, state, platform or date. Open one to inspect each agent's artifacts and history.</p></div>
        <button className="btn primary" onClick={() => setCreating(true)}><Icon name="megaphone" size={16} />New campaign</button>
      </section>
      <section className="glass card">
        <div className="filters" role="group" aria-label="Filters">
          <input className="input" aria-label="Search campaigns" placeholder="Search" value={f.q ?? ""} onChange={(e) => set("q", e.target.value)} />
          <select className="input" aria-label="Brand" value={f.brandId ?? ""} onChange={(e) => set("brandId", e.target.value)}>
            <option value="">All brands</option>{brands.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <select className="input" aria-label="State" value={f.state ?? ""} onChange={(e) => set("state", e.target.value)}>
            <option value="">All states</option>{STATES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
          </select>
          <select className="input" aria-label="Platform" value={f.platform ?? ""} onChange={(e) => set("platform", e.target.value)}>
            <option value="">All platforms</option><option value="instagram">Instagram</option><option value="youtube">YouTube</option>
          </select>
          <input className="input" type="date" aria-label="Created from" value={f.from?.slice(0, 10) ?? ""} onChange={(e) => set("from", e.target.value ? new Date(e.target.value).toISOString() : "")} />
          <input className="input" type="date" aria-label="Created to" value={f.to?.slice(0, 10) ?? ""} onChange={(e) => set("to", e.target.value ? new Date(e.target.value + "T23:59:59Z").toISOString() : "")} />
        </div>
        <div className="divider" />
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : data && data.items.length === 0 ? (
          <Empty title="No campaigns match" icon="megaphone">Clear the filters, create a campaign, or run the demo.</Empty>
        ) : data && (
          <div className="tablewrap">
            <table>
              <thead><tr><th>Campaign</th><th>State</th><th>Mode</th><th>Step</th><th>Goals</th><th>Model spend</th><th>Updated</th></tr></thead>
              <tbody>
                {data.items.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => (location.hash = `workflow/${c.id}`)}>
                    <td><a className="link" href={`#workflow/${c.id}`}>{c.name}</a> <DemoTag show={c.demo} /><div className="faint" style={{ fontSize: 12 }}>{c.markets.join(", ")} · {c.languages.join("/").toUpperCase()}</div></td>
                    <td><Status s={c.paused ? "paused" : c.state} /></td>
                    <td className="muted">{c.mode}</td>
                    <td className="muted" style={{ maxWidth: 260 }}>{c.currentStep ?? "—"}</td>
                    <td className="num faint">{c.goals.leads} leads · {c.goals.meetings} mtgs</td>
                    <td className="num">{fmtMoney(c.spendMinor, "USD")}</td>
                    <td className="faint">{ago(c.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={data.page} pages={data.pages} onPage={(p) => setF((x) => ({ ...x, page: String(p) }))} />}
      </section>
      {creating && <NewCampaign onClose={() => setCreating(false)} />}
    </>
  );
}

function NewCampaign({ onClose }: { onClose: () => void }) {
  const brands = useApi<Brands>("/api/brands", undefined, 0);
  const integ = useApi<IntegrationsData>("/api/integrations", undefined, 0);
  const brand = brands.data?.[0];
  const [form, setForm] = useState({ name: "", objective: "Book walkthroughs with UAE SME owners. Keyword DEMO.", offer: "Free 15-minute dispatch walkthrough", audience: "", markets: "Dubai, Abu Dhabi", en: true, ar: true, mode: "assisted", freq: "3 per week", budget: "2500", schedule: "", autoStart: true, channels: [] as string[] });
  const { run, busy } = useAction();
  const accounts = (integ.data?.accounts ?? []).filter((a) => a.account.brandId === brand?.id);
  const up = (k: string, v: unknown) => setForm((f) => ({ ...f, [k]: v }));
  const submit = async () => {
    if (!brand) return;
    const r = await run(() => api.post<{ id: string }>("/api/campaigns", {
      brandId: brand.id, name: form.name, objective: form.objective, offer: form.offer, audience: form.audience || brand.audience,
      markets: form.markets.split(",").map((s) => s.trim()).filter(Boolean), languages: [form.en && "en", form.ar && "ar"].filter(Boolean),
      channels: form.channels, mode: form.mode, postingFrequency: form.freq, budgetMinor: Math.round(Number(form.budget || 0) * 100), currency: brand.currency,
      scheduleAt: form.schedule ? new Date(form.schedule).toISOString() : null, autoStart: form.autoStart,
    }), "Campaign created");
    if (r) { onClose(); location.hash = `workflow/${r.id}`; }
  };
  return (
    <Modal title="New campaign" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="field"><label htmlFor="nc-brand">Brand</label><input id="nc-brand" className="input" value={brand?.name ?? ""} readOnly /></div>
        <div className="field"><label htmlFor="nc-name">Name</label><input id="nc-name" className="input" required minLength={3} value={form.name} onChange={(e) => up("name", e.target.value)} placeholder="Ramadan same-day promo" /></div>
        <div className="field"><label htmlFor="nc-obj">Objective (include the comment keyword, e.g. “Keyword DEMO”)</label><input id="nc-obj" className="input" value={form.objective} onChange={(e) => up("objective", e.target.value)} /></div>
        <div className="grid g2">
          <div className="field"><label htmlFor="nc-offer">Offer</label><input id="nc-offer" className="input" value={form.offer} onChange={(e) => up("offer", e.target.value)} /></div>
          <div className="field"><label htmlFor="nc-markets">Markets</label><input id="nc-markets" className="input" value={form.markets} onChange={(e) => up("markets", e.target.value)} /></div>
        </div>
        <div className="field"><label htmlFor="nc-aud">Audience (blank uses the brand audience)</label><input id="nc-aud" className="input" value={form.audience} onChange={(e) => up("audience", e.target.value)} placeholder={brand?.audience} /></div>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="eyebrow" style={{ marginBottom: 6 }}>Channels</legend>
          {accounts.length === 0 && <span className="faint">No connected accounts.</span>}
          {accounts.map(({ account: a }) => (
            <label key={a.id} className="row" style={{ fontSize: 13 }}>
              <input type="checkbox" checked={form.channels.includes(a.id)} onChange={(e) => up("channels", e.target.checked ? [...form.channels, a.id] : form.channels.filter((x) => x !== a.id))} />
              {a.platform} @{a.handle} <ModeTag mode={a.mode} />
            </label>
          ))}
        </fieldset>
        <div className="grid g4">
          <div className="field"><label htmlFor="nc-mode">Mode</label><select id="nc-mode" className="input" value={form.mode} onChange={(e) => up("mode", e.target.value)}><option value="manual">Manual</option><option value="assisted">Assisted</option><option value="automated">Automated</option></select></div>
          <div className="field"><label htmlFor="nc-freq">Frequency</label><input id="nc-freq" className="input" value={form.freq} onChange={(e) => up("freq", e.target.value)} /></div>
          <div className="field"><label htmlFor="nc-budget">Budget ({brand?.currency})</label><input id="nc-budget" className="input" type="number" min={0} value={form.budget} onChange={(e) => up("budget", e.target.value)} /></div>
          <div className="field"><label htmlFor="nc-sched">First post (optional)</label><input id="nc-sched" className="input" type="datetime-local" value={form.schedule} onChange={(e) => up("schedule", e.target.value)} /></div>
        </div>
        <div className="row">
          <label className="row"><input type="checkbox" checked={form.en} onChange={(e) => up("en", e.target.checked)} /> English</label>
          <label className="row"><input type="checkbox" checked={form.ar} onChange={(e) => up("ar", e.target.checked)} /> Arabic (RTL)</label>
          <label className="row"><input type="checkbox" checked={form.autoStart} onChange={(e) => up("autoStart", e.target.checked)} /> Start research now</label>
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !form.name || !form.channels.length}>Create campaign</button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ workflow
export function WorkflowPage({ id, stage }: { id: string; stage?: string }) {
  const { data, error, loading } = useApi<CampaignDetail>(`/api/campaigns/${id}`, undefined, 1500);
  const { run, busy } = useAction();
  const sel = stage ?? "research";
  if (error) return <ErrorNote error={error} />;
  if (loading || !data) return <div className="glass card"><Loading rows={8} /></div>;
  const c = data.campaign;
  const act = (path: string, body: unknown, ok: string, method: "post" | "patch" = "post") => run(() => (method === "post" ? api.post(path, body) : api.patch(path, body)), ok);
  const stageInfo = data.stages.find((s) => s.agent === sel)!;
  return (
    <>
      <section className="hero">
        <div>
          <div className="eyebrow"><a className="link" href="#campaigns">Campaigns</a> / {data.brand.name}</div>
          <h1>{c.name} <DemoTag show={c.demo} /></h1>
          <p className="row" style={{ gap: 8 }}><Status s={c.paused ? "paused" : c.state} /> <span className="pill plain">{c.mode} mode</span> <span className="muted">{c.currentStep ?? "Not started"}</span></p>
        </div>
        <div className="row">
          {(c.state === "draft" || c.state === "failed") && <button className="btn primary" disabled={busy} onClick={() => act(`/api/campaigns/${id}/run`, {}, "Pipeline started")}><Icon name="play" size={16} />Run pipeline</button>}
          {c.mode === "manual" && c.state === "researching" && data.briefs.length > 0 && !data.contents.length && <button className="btn primary" onClick={() => act(`/api/campaigns/${id}/stages/content/rerun`, {}, "Content queued")}>Start Content Engine</button>}
          {c.mode === "manual" && c.state === "writing" && data.contents.length > 0 && !data.currentMedia.length && <button className="btn primary" onClick={() => act(`/api/campaigns/${id}/stages/production/rerun`, {}, "Production queued")}>Start Production</button>}
          {c.state !== "archived" && <button className="btn" onClick={() => act(`/api/campaigns/${id}`, { paused: !c.paused }, c.paused ? "Resumed" : "Paused", "patch")}><Icon name={c.paused ? "play" : "pause"} size={16} />{c.paused ? "Resume" : "Pause"}</button>}
          {c.state !== "archived" && <button className="btn" onClick={() => act(`/api/campaigns/${id}/cancel`, {}, "Unpublished work cancelled")}>Cancel unpublished</button>}
          {c.state !== "archived" && c.state !== "publishing" && <button className="btn ghost" onClick={() => act(`/api/campaigns/${id}`, { archived: true }, "Archived", "patch")}>Archive</button>}
        </div>
      </section>

      <section className="pipeline" aria-label="Agent pipeline">
        {data.stages.map((s, i) => (
          <a key={s.agent} href={`#workflow/${id}/${s.agent}`} className="stage" data-status={s.status} aria-pressed={sel === s.agent} style={{ ["--agent" as string]: AGENT_COLORS[s.agent], textDecoration: "none" }}>
            <span className="row" style={{ gap: 6 }}><Icon name={AGENT_ICON[s.agent]} size={16} /><span className="faint mono" style={{ fontSize: 11 }}>0{i + 1}</span></span>
            <strong style={{ fontSize: 13 }}>{AGENT_NAMES[s.agent]}</strong>
            <span className="bar"><i /></span>
            <span className="faint" style={{ fontSize: 11.5 }}>{s.status} · {s.runs} run{s.runs === 1 ? "" : "s"}{s.retries ? ` · ${s.retries} retries` : ""}</span>
          </a>
        ))}
      </section>

      <div className="split">
        <section className="glass card" style={{ ["--agent" as string]: AGENT_COLORS[sel] }}>
          <StagePanel data={data} stage={sel} />
        </section>
        <aside className="stack">
          <section className="glass card">
            <div className="card-h"><h2>{AGENT_NAMES[sel]} runs</h2><span className="faint num">{fmtDur(stageInfo.durationMs)} · {fmtMoney(stageInfo.spendMinor, "USD")}</span></div>
            {data.runs.filter((r) => r.agent === sel).length === 0 ? <Empty title="No runs yet">This agent runs when the previous stage hands off.</Empty> : (
              <div className="stack">
                {data.runs.filter((r) => r.agent === sel).slice(0, 8).map((r) => (
                  <details key={r.id} className="glass" style={{ padding: "8px 12px", boxShadow: "none" }}>
                    <summary className="row" style={{ cursor: "pointer" }}><Status s={r.status} /> <span className="mono" style={{ fontSize: 12 }}>{r.stage}</span><span className="spacer" /><span className="faint">{fmtDur(r.durationMs)} · {ago(r.startedAt)}</span></summary>
                    <dl className="kv" style={{ marginTop: 8 }}>
                      <dt>Owner</dt><dd>{r.owner}</dd><dt>Retries</dt><dd className="num">{r.retries}</dd><dt>Spend</dt><dd className="num">{fmtMoney(r.spendMinor, "USD")}</dd>
                      {r.error && (<><dt>Error</dt><dd style={{ color: "var(--bad)" }}>{r.error}</dd></>)}
                    </dl>
                    <div className="eyebrow" style={{ marginTop: 8 }}>Inputs</div><pre className="code">{JSON.stringify(r.inputs, null, 1)}</pre>
                    <div className="eyebrow">Outputs</div><pre className="code">{JSON.stringify(r.outputs, null, 1)}</pre>
                  </details>
                ))}
              </div>
            )}
          </section>
          <section className="glass card">
            <div className="card-h"><h2>Event history</h2><span className="faint">{data.events.length}</span></div>
            <div className="timeline" style={{ maxHeight: 360, overflow: "auto" }}>
              {data.events.slice(0, 60).map((e) => (
                <div key={e.id} className="tl"><span className="dot" /><span><b>{e.action.replace(/[._]/g, " ")}</b> <span className="faint">· {e.actor}</span></span><span className="faint">{ago(e.createdAt)}</span></div>
              ))}
            </div>
          </section>
          <section className="glass card">
            <div className="card-h"><h2>Jobs</h2></div>
            <div className="stack">
              {data.jobs.slice(0, 10).map((j) => (
                <div key={j.id} className="row" style={{ fontSize: 12.5 }}>
                  <Status s={j.status} /><span className="mono">{j.type}</span><span className="faint">try {j.attempts}/{j.maxAttempts}</span><span className="spacer" />
                  {(j.status === "failed" || j.status === "dead") && <button className="btn sm" onClick={() => act(`/api/jobs/${j.id}/replay`, {}, "Replay queued")}>Replay</button>}
                  {j.status === "queued" && <button className="btn sm ghost" onClick={() => act(`/api/jobs/${j.id}/cancel`, {}, "Cancelled")}>Cancel</button>}
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}

function Rerun({ id, stage, label }: { id: string; stage: string; label: string }) {
  const [fb, setFb] = useState("");
  const { run, busy } = useAction();
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api.post(`/api/campaigns/${id}/stages/${stage}/rerun`, { feedback: fb || undefined }), `${label} queued. Earlier versions are kept.`).then(() => setFb("")); }}>
      {stage !== "production" && <input className="input" style={{ flex: 1, minWidth: 180 }} aria-label="Direction for this regeneration" placeholder="Optional direction, e.g. lead with Friday delivery" value={fb} onChange={(e) => setFb(e.target.value)} />}
      <button className="btn sm" disabled={busy}><Icon name="refresh" size={14} />{label}</button>
    </form>
  );
}

function StagePanel({ data, stage }: { data: CampaignDetail; stage: string }) {
  const id = data.campaign.id;
  const { run } = useAction();
  if (stage === "research") {
    const b = data.briefs[0];
    if (!b) return <Empty title="No brief yet" icon="research">The Research agent gathers authorized sources and writes a brief with evidence and confidence.</Empty>;
    return (
      <div className="stack">
        <div className="card-h"><h2>Brief v{b.version}</h2><span className="row"><span className="pill plain">confidence {Math.round(b.confidence * 100)}%</span><span className="faint">{b.schemaVersion} · {b.model}</span></span></div>
        <p style={{ margin: 0 }}>{b.summary}</p>
        <dl className="kv"><dt>Market</dt><dd>{b.market}</dd><dt>Audience</dt><dd>{b.targetAudience}</dd>{b.appliedExperimentIds.length > 0 && (<><dt>Experiments applied</dt><dd>{b.appliedExperimentIds.length}</dd></>)}</dl>
        <div className="grid g2">
          <div><h3>Trends</h3>{b.trends.map((t, i) => <div key={i} className="row" style={{ padding: "4px 0" }}><span className="num pill plain">{t.score.toFixed(2)}</span><span>{t.topic}</span></div>)}</div>
          <div><h3>Competitor outliers</h3>{b.outliers.map((o, i) => <div key={i} style={{ padding: "4px 0" }}><b className="num">{o.multiple}×</b> median · <span className="muted">{o.post}</span></div>)}</div>
          <div><h3>Comment themes</h3>{b.commentThemes.map((t, i) => <div key={i} className="row" style={{ padding: "4px 0" }}><span className="num">{Math.round(t.share * 100)}%</span>{t.theme}</div>)}</div>
          <div><h3>Hypotheses</h3>{b.hypotheses.map((h, i) => <div key={i} style={{ padding: "4px 0" }}>{h.statement} <span className="faint num">({Math.round(h.confidence * 100)}%)</span></div>)}</div>
        </div>
        <h3>Sources <span className="faint">(untrusted input, sanitized)</span></h3>
        <div className="tablewrap"><table><thead><tr><th>Source</th><th>Kind</th><th>Published</th><th>Evidence</th></tr></thead><tbody>
          {data.sources.map((s) => <tr key={s.id}><td><a className="link" href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a><div className="faint" style={{ fontSize: 12 }}>{s.publisher} · retrieved {fmtTime(s.retrievedAt)}</div></td><td><span className="pill plain">{s.kind}</span></td><td className="faint">{fmtTime(s.publishedAt)}</td><td className="muted" style={{ maxWidth: 320 }}>{s.excerpt}</td></tr>)}
        </tbody></table></div>
        <Rerun id={id} stage="research" label="Regenerate brief" />
        {data.briefs.length > 1 && <div className="faint">Earlier versions: {data.briefs.slice(1).map((x) => `v${x.version}`).join(", ")}</div>}
      </div>
    );
  }
  if (stage === "content") {
    const cv = data.latestContent;
    if (!cv) return <Empty title="No content package yet" icon="pen">The Content Engine writes hook options, a script and per-channel captions in English and Arabic.</Empty>;
    return (
      <div className="stack">
        <div className="card-h"><h2>Content package v{cv.version}</h2><span className="row"><a className="btn sm" href={`#studio/${id}`}><Icon name="pen" size={14} />Edit in Studio</a></span></div>
        <h3>Hook options</h3>
        <div className="hooks">{cv.hooks.map((h) => <div key={h.id} className="hook" data-selected={h.id === cv.selectedHookId}><span className="num pill plain">{h.score.toFixed(2)}</span><div className="stack" style={{ gap: 2 }}><strong>{h.text}</strong><span className="faint">{h.pattern}{h.id === cv.selectedHookId ? " · selected" : ""}</span></div></div>)}</div>
        <h3>Script</h3>
        <div>{cv.script.map((s, i) => <div key={s.id} className="scene"><span className="faint mono">{i + 1} · {s.durationSec}s</span><div><strong>{s.onScreen}</strong><div className="muted">VO: {s.voiceover}</div><div className="faint" style={{ fontSize: 12 }}>Visual: {s.visual}</div></div></div>)}</div>
        <h3>Channel copy</h3>
        <div className="grid g2">{cv.channelCopy.map((c) => (
          <div key={c.accountId} className="glass card" style={{ boxShadow: "none" }}>
            <div className="row"><strong>{c.platform}</strong><span className="faint">{c.cta}</span></div>
            {c.title && <div className="muted" style={{ marginTop: 6 }}>Title: {c.title}</div>}
            <p style={{ marginBottom: 6 }}>{c.caption.en}</p>
            {c.caption.ar && <p className="ar" lang="ar" dir="rtl" style={{ margin: "6px 0" }}>{c.caption.ar}</p>}
            <div className="faint" style={{ fontSize: 12 }}>{c.hashtags.join(" ")}</div>
            <div className="faint mono" style={{ fontSize: 11, overflowWrap: "anywhere" }}>{c.link}</div>
          </div>
        ))}</div>
        <h3>Checks</h3>
        <div className="stack">{cv.checks.map((k) => <div key={k.id} className="row"><Status s={k.status} /><span className="pill plain">{k.kind.replace("_", " ")}</span><span className="muted">{k.message}</span></div>)}</div>
        <div className="faint">Disclosures: {cv.disclosures.join(" ") || "none"} · Sources: {cv.sources.length}</div>
        <Rerun id={id} stage="content" label="Regenerate content" />
      </div>
    );
  }
  if (stage === "production") {
    const m = data.currentMedia;
    if (!m.length) return <Empty title="Nothing rendered yet" icon="clapper">Production builds the storyboard, voiceover, subtitles and a vertical 1080×1920 render.</Empty>;
    const video = m.find((x) => x.kind === "video"), thumb = m.find((x) => x.kind === "thumbnail"), sb = m.find((x) => x.kind === "storyboard");
    return (
      <div className="stack">
        <div className="card-h"><h2>Media package v{m[0].version}</h2><span className="faint">{m[0].renderer}</span></div>
        <div className="row" style={{ alignItems: "flex-start", gap: 18 }}>
          <div className="phone">{video ? <video src={video.url} poster={thumb?.url} controls playsInline muted aria-label="Rendered short" /> : thumb && <img src={thumb.url} alt="Thumbnail preview" />}</div>
          <div className="stack" style={{ flex: 1, minWidth: 220 }}>
            {!video && <div className="pill warn">Preview render: this environment draws the storyboard and thumbnail. The server renders MP4 with FFmpeg.</div>}
            <table><thead><tr><th>Asset</th><th>Format</th><th>Check</th><th /></tr></thead><tbody>
              {m.map((a) => <tr key={a.id}><td>{a.kind.replace("_", " ")}</td><td className="faint num">{a.width ? `${a.width}×${a.height}` : a.mime}{a.durationSec ? ` · ${a.durationSec}s` : ""}</td><td>{a.validation.ok ? <span className="check">OK</span> : <span className="cross">{a.validation.issues.join("; ")}</span>}</td><td><a className="link" href={a.url} download target="_blank" rel="noreferrer">Download</a></td></tr>)}
            </tbody></table>
            <div><div className="eyebrow">Provenance & rights</div>{m[0].provenance.map((p, i) => <div key={i} className="faint" style={{ fontSize: 12 }}>{p.generatedBy}: {p.source} · {p.license}</div>)}<div className="faint" style={{ fontSize: 12 }}>{m[0].rights.notes}</div></div>
            <Rerun id={id} stage="production" label="Rerender" />
          </div>
        </div>
        {sb && <img className="storyboard" src={sb.url} alt="Storyboard of all scenes" />}
      </div>
    );
  }
  if (stage === "distribution") {
    return (
      <div className="stack">
        <div className="card-h"><h2>Approvals</h2></div>
        {data.approvals.length === 0 ? <span className="faint">No approval requested yet.</span> : data.approvals.slice(0, 5).map((a) => (
          <div key={a.id} className="row"><Status s={a.status} /><span className="muted">v{data.contents.find((c) => c.id === a.contentVersionId)?.version} · {a.accountIds.length} accounts · {a.decidedBy ?? "awaiting reviewer"}</span><span className="faint">{a.note}</span>{a.status === "pending" && <a className="link" href="#approvals">Review</a>}</div>
        ))}
        <div className="card-h" style={{ marginTop: 10 }}><h2>Publications</h2><span className="faint">one record per account</span></div>
        {data.publications.length === 0 ? <Empty title="Nothing scheduled" icon="rocket">After approval, Distribution schedules and publishes each account independently.</Empty> : (
          <div className="tablewrap"><table><thead><tr><th>Account</th><th>Status</th><th>Scheduled</th><th>Published</th><th>Post</th><th>Tries</th><th /></tr></thead><tbody>
            {data.publications.map((p) => {
              const acc = data.accounts.find((a) => a.id === p.accountId);
              return (
                <tr key={p.id}>
                  <td>{p.platform} <span className="faint">@{acc?.handle}</span> {p.dryRun && <span className="pill info plain">dry run</span>}</td>
                  <td><Status s={p.status} />{p.lastError && <div className="faint" style={{ fontSize: 12, maxWidth: 240 }}>{p.lastError}</div>}</td>
                  <td className="faint">{fmtTime(p.scheduledAt)}</td><td className="faint">{fmtTime(p.publishedAt)}</td>
                  <td className="mono" style={{ fontSize: 11.5 }}>{p.url ? <a className="link" href={p.url} target="_blank" rel="noreferrer">{p.externalPostId}</a> : "—"}</td>
                  <td className="num">{p.attempts + 1}</td>
                  <td>{p.status === "failed" && <button className="btn sm" onClick={() => run(() => api.post(`/api/publications/${p.id}/retry`), "Retry queued for this destination only")}>Retry</button>}</td>
                </tr>
              );
            })}
          </tbody></table></div>
        )}
      </div>
    );
  }
  if (stage === "engagement") {
    return (
      <div className="stack">
        <div className="card-h"><h2>Conversations</h2><a className="link" href="#inbox">Open Social Inbox</a></div>
        {data.conversations.length === 0 ? <Empty title="No inbound yet" icon="chat">Comments and DMs on this campaign's posts land here, classified by intent.</Empty> : data.conversations.map((cv) => (
          <div key={cv.id} className="row" style={{ padding: "6px 0", borderBottom: "1px dashed var(--line)" }}>
            <strong>@{cv.participantHandle}</strong><span className="pill plain">{cv.platform} {cv.kind}</span>{cv.intent && <span className="pill accent">{cv.intent.replace("_", " ")} {cv.intentConfidence !== null ? Math.round(cv.intentConfidence * 100) + "%" : ""}</span>}<Status s={cv.status} /><span className="spacer" />{cv.leadId && <a className="link" href="#crm">Lead</a>}
          </div>
        ))}
      </div>
    );
  }
  if (stage === "analytics") {
    const r = data.report;
    if (!r) return <Empty title="No metrics yet" icon="chart">Analytics ingests reach and engagement after publishing and flags anything the platform does not report.</Empty>;
    return (
      <div className="stack">
        <div className="card-h"><h2>Results</h2><span className="faint">fresh as of {fmtTime(r.freshness)}</span></div>
        <div className="kpis">
          <div className="glass stat"><div className="k">Views</div><div className="v">{fmtNum(r.engagement.views)}</div></div>
          <div className="glass stat"><div className="k">Engagement rate</div><div className="v">{r.engagement.engagementRate ?? "—"}%</div></div>
          <div className="glass stat"><div className="k">Qualified leads</div><div className="v">{r.funnel.qualifiedLeads}</div></div>
          <div className="glass stat"><div className="k">Meetings</div><div className="v">{r.funnel.meetings}</div></div>
        </div>
        <table><thead><tr><th>Platform</th><th>Views</th><th>Eng. rate</th><th>Avg watch</th><th>Missing</th></tr></thead><tbody>
          {r.byPlatform.map((p) => <tr key={p.publicationId}><td>{p.platform}</td><td className="num">{fmtNum(p.views)}</td><td className="num">{p.engagementRate ?? "—"}%</td><td className="num">{p.avgWatchPct ?? "—"}{p.avgWatchPct !== null ? "%" : ""}</td><td className="faint" style={{ fontSize: 12 }}>{p.missing.map((m) => m.metric).join(", ") || "none"}</td></tr>)}
        </tbody></table>
        <div className="faint">Pipeline <MoneyList items={r.funnel.pipeline} /> · Collected <MoneyList items={r.funnel.collected} empty="none yet" /> · {r.attributionRule}</div>
        {data.experiments.map((e) => <div key={e.id} className="glass card" style={{ boxShadow: "none" }}><div className="row"><Status s={e.status} /><Status s={e.uncertainty} label={e.uncertainty.replace("_", " ")} /><span className="faint num">n={fmtNum(e.sampleSize)} {e.denominator}</span></div><p style={{ marginBottom: 0 }}>{e.hypothesis}</p></div>)}
      </div>
    );
  }
  return (
    <div className="stack">
      <div className="card-h"><h2>Leads and meetings</h2><a className="link" href="#crm">Open CRM</a></div>
      {data.leads.length === 0 ? <Empty title="No leads yet" icon="coins">Qualifying comments and DMs create one deduplicated lead each, with the post and campaign that produced them.</Empty> : (
        <table><thead><tr><th>Lead</th><th>Stage</th><th>Score</th><th>Meeting</th></tr></thead><tbody>
          {data.leads.map((l) => <tr key={l.id}><td>@{l.handle} <span className="faint">{l.platform}</span></td><td><Status s={l.stage} /></td><td className="num">{l.score}</td><td className="faint">{fmtTime(data.meetings.find((m) => m.leadId === l.id)?.slotStart)}</td></tr>)}
        </tbody></table>
      )}
    </div>
  );
}
