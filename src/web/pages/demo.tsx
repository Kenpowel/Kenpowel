import { useState } from "react";
import { api, getTransport } from "../api.js";
import type { DemoData, ReplayData } from "../types.js";
import { Empty, Icon, Loading, Status, useAction, useApi } from "../ui.js";

export function DemoPage() {
  const { data, loading } = useApi<DemoData>("/api/demo", undefined, 1000);
  const [pause, setPause] = useState(false);
  const [chaos, setChaos] = useState(false);
  const [replay, setReplay] = useState<ReplayData | null>(null);
  const { run, busy } = useAction();
  const start = (fresh: boolean) => run(() => api.post("/api/demo/run", { pauseAtApproval: pause, chaos, fresh }), fresh ? "New demo run started" : "Demo started");
  const done = data?.steps.filter((s) => s.done).length ?? 0;
  const t = getTransport() as { reset?: () => void };
  return (
    <>
      <section className="hero">
        <div>
          <div className="eyebrow">Guided demo · fixture accounts only</div>
          <h1>Watch one campaign go from brief to booked meeting</h1>
          <p>Run Demo creates real records and runs every worker stage: research, script, render, approval, simulated publishing to Instagram and YouTube, an inbound “DEMO” comment, reply, lead, booking, analytics and a research recommendation. Nothing is posted to a real account.</p>
        </div>
      </section>
      <div className="split">
        <section className="glass card stack">
          <div className="card-h">
            <h2>Progress {data?.campaign && <span className="faint num">{done}/{data.steps.length}</span>}</h2>
            {data?.campaign && <a className="link" href={`#workflow/${data.campaign.id}`}>Open workflow</a>}
          </div>
          {loading && !data ? <Loading /> : !data?.campaign ? (
            <Empty title="Ready when you are" icon="play">Choose options on the right and press Run demo. It takes a few seconds.</Empty>
          ) : (
            <div className="steps">
              {data.steps.map((s, i) => (
                <div key={s.key} className="stepi" data-done={s.done}>
                  <span className="n">{s.done ? "✓" : i + 1}</span>
                  <span className="stack" style={{ gap: 0 }}><strong style={{ fontSize: 13.5 }}>{s.label}</strong><span className="faint" style={{ fontSize: 12 }}>{s.detail || (s.done ? "" : "waiting")}</span></span>
                  {s.link && s.done ? <a className="link" href={s.link}>Inspect</a> : <span className="faint">…</span>}
                </div>
              ))}
            </div>
          )}
          {data?.campaign && <div className="row"><Status s={data.campaign.paused ? "paused" : data.campaign.state} /><span className="muted">{data.campaign.currentStep}</span></div>}
          {data?.campaign?.state === "awaiting_approval" && <a className="btn primary" href="#approvals"><Icon name="check" size={16} />Review and approve</a>}
        </section>
        <aside className="stack">
          <section className="glass card stack">
            <h2>Run</h2>
            <label className="row"><input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} /> Stop at approval so I can review it</label>
            <label className="row"><input type="checkbox" checked={chaos} onChange={(e) => setChaos(e.target.checked)} /> Chaos mode: Instagram times out once, YouTube returns 429 once</label>
            <div className="row">
              <button className="btn primary" disabled={busy} onClick={() => start(false)}><Icon name="play" size={16} />{data?.campaign ? "Continue demo" : "Run demo"}</button>
              {data?.campaign && <button className="btn" disabled={busy} onClick={() => start(true)}>Start a fresh run</button>}
            </div>
            <p className="faint" style={{ margin: 0, fontSize: 12 }}>A fresh run reuses the same demo commenters, so you can see leads update instead of duplicating.</p>
          </section>
          <section className="glass card stack">
            <h2>Prove there are no duplicate side effects</h2>
            <p className="muted" style={{ margin: 0 }}>Replays the publish jobs, re-delivers the same webhook and books the same meeting again.</p>
            <button className="btn" disabled={busy || !data?.steps.every((s) => s.done)} onClick={async () => { const r = await run(() => api.post<ReplayData>(`/api/demo/replay/${data!.campaign!.id}`)); if (r) setReplay(r); }}><Icon name="refresh" size={16} />Replay side effects</button>
            {replay && (
              <div className="stack">
                {replay.results.map((r, i) => <div key={i} style={{ fontSize: 13 }}><b>{r.action}:</b> <span className="muted">{r.outcome}</span></div>)}
                <div className={`pill ${replay.duplicatesCreated === 0 ? "good" : "bad"}`}>{replay.duplicatesCreated === 0 ? "0 duplicates created" : `${replay.duplicatesCreated} duplicates created`}</div>
              </div>
            )}
          </section>
          {t.reset && (
            <section className="glass card stack">
              <h2>Browser demo</h2>
              <p className="muted" style={{ margin: 0 }}>This preview runs the real engine in your browser with fixture providers. Data stays on this device.</p>
              <button className="btn ghost" onClick={() => t.reset!()}>Reset all demo data</button>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
