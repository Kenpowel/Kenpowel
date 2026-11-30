import { useState } from "react";
import { api } from "../api.js";
import type { AnalyticsData, CalendarData, IntegrationsData, JobsData, ResearchData } from "../types.js";
import { DemoTag, Empty, ErrorNote, Loading, ModeTag, MoneyList, Pager, Stat, Status, ago, fmtNum, fmtTime, useAction, useApi, PlatformOptions, PLATFORMS, platformLabel } from "../ui.js";

export function AnalyticsPage() {
  const { data, error, loading } = useApi<AnalyticsData>("/api/analytics", undefined, 4000);
  const { run, busy } = useAction();
  if (error) return <ErrorNote error={error} />;
  if (loading || !data) return <div className="glass card"><Loading rows={6} /></div>;
  const w = data.weekly;
  return (
    <>
      <section className="hero"><div><div className="eyebrow">Analytics · last 7 days</div><h1>What worked, and what Research should test next</h1><p>Platform metrics stay separate from leads, meetings, pipeline and collected revenue. Missing platform data is flagged with the reason.</p></div></section>
      <section className="kpis">
        <Stat k="Posts measured" v={w.posts} icon="film" />
        <Stat k="Views" v={fmtNum(w.views)} icon="chart" />
        <Stat k="New leads" v={w.leads} icon="users" />
        <Stat k="Meetings" v={w.meetings} icon="calendar" />
      </section>
      {data.reports.length === 0 ? <div className="glass card"><Empty title="No metrics yet" icon="chart">Metrics arrive after a post is published. Run the demo to see a full report.</Empty></div> : data.reports.map((r) => {
        const maxV = Math.max(1, ...r.byPlatform.map((p) => p.views ?? 0));
        return (
          <section key={r.campaignId} className="glass card stack">
            <div className="card-h"><h2><a className="link" href={`#workflow/${r.campaignId}/analytics`}>{r.name}</a></h2><span className="faint">metrics as of {fmtTime(r.freshness)}</span></div>
            <div className="grid g4">
              <div><div className="eyebrow">Engagement</div><div className="num" style={{ fontSize: 20 }}>{r.engagement.engagementRate ?? "—"}%</div><div className="faint">{fmtNum(r.engagement.interactions)} interactions / {fmtNum(r.engagement.views)} views</div></div>
              <div><div className="eyebrow">Qualified leads</div><div className="num" style={{ fontSize: 20 }}>{r.funnel.qualifiedLeads}</div><div className="faint">{r.funnel.conversations} conversations</div></div>
              <div><div className="eyebrow">Meetings</div><div className="num" style={{ fontSize: 20 }}>{r.funnel.meetings}</div></div>
              <div><div className="eyebrow">Pipeline · Collected</div><div style={{ fontSize: 15 }}><MoneyList items={r.funnel.pipeline} empty="0" /> · <MoneyList items={r.funnel.collected} empty="0" /></div></div>
            </div>
            <div className="grid g2">
              <div>
                <h3>Views by destination</h3>
                <div className="bars" role="img" aria-label="Views per platform">{r.byPlatform.map((p) => <div key={p.publicationId} style={{ height: `${((p.views ?? 0) / maxV) * 100}%` }} title={`${p.platform}: ${fmtNum(p.views)}`} />)}</div>
                <div className="row" style={{ justifyContent: "space-around" }}>{r.byPlatform.map((p) => <span key={p.publicationId} className="faint">{platformLabel(p.platform)} · {fmtNum(p.views)}</span>)}</div>
              </div>
              <div>
                <h3>Missing metrics</h3>
                {r.missingMetrics.length === 0 ? <span className="faint">None</span> : r.missingMetrics.map((m, i) => <div key={i} style={{ fontSize: 12.5, padding: "3px 0" }}><span className="pill warn plain">{m.platform} · {m.metric}</span> <span className="faint">{m.reason}</span></div>)}
              </div>
            </div>
            <div className="faint" style={{ fontSize: 12 }}>Attribution: {r.attributionRule}</div>
          </section>
        );
      })}
      <section className="glass card stack">
        <div className="card-h"><h2>Experiments for Research</h2><span className="faint">accepted ones feed the next campaign's brief</span></div>
        {data.experiments.length === 0 ? <Empty title="No proposals yet">Analytics proposes one experiment per campaign once metrics arrive, with sample size and confidence.</Empty> : data.experiments.map((e) => (
          <div key={e.id} className="glass card" style={{ boxShadow: "none" }}>
            <div className="row"><Status s={e.status} /><Status s={e.uncertainty} label={e.uncertainty === "low_sample" ? "low sample: treat as directional" : e.uncertainty} /><span className="faint num">n={fmtNum(e.sampleSize)} {e.denominator} · confidence {Math.round(e.confidence * 100)}%</span><span className="spacer" />
              {e.status === "proposed" && <><button className="btn sm ghost" disabled={busy} onClick={() => run(() => api.post(`/api/experiments/${e.id}/decision`, { decision: "rejected" }), "Rejected")}>Reject</button><button className="btn sm primary" disabled={busy} onClick={() => run(() => api.post(`/api/experiments/${e.id}/decision`, { decision: "accepted" }), "Accepted for the next research run")}>Accept for next run</button></>}
            </div>
            <p style={{ marginBottom: 4 }}>{e.hypothesis}</p>
            <div className="faint" style={{ fontSize: 12 }}>Change: {e.change} · Period {fmtTime(e.comparisonPeriod.from)} to {fmtTime(e.comparisonPeriod.to)} · {e.evidence.map((x) => `${x.metric} A=${x.a} B=${x.b} (${x.note})`).join("; ")}{e.appliedToCampaignId && <> · applied to <a className="link" href={`#workflow/${e.appliedToCampaignId}/research`}>next campaign</a></>}</div>
          </div>
        ))}
      </section>
    </>
  );
}

export function IntegrationsPage() {
  const { data, error, loading } = useApi<IntegrationsData>("/api/integrations", undefined, 3000);
  const { run, busy } = useAction();
  if (error) return <ErrorNote error={error} />;
  if (loading || !data) return <div className="glass card"><Loading rows={6} /></div>;
  const yes = (b: boolean) => (b ? <span className="check">Yes</span> : <span className="faint">No</span>);
  return (
    <>
      <section className="hero"><div><div className="eyebrow">Integrations</div><h1>Connected accounts and what each can do</h1><p>New connections start in dry run. Fixture accounts power the demo and never touch a real platform. Unsupported actions are hidden and handed to a person.</p></div></section>
      <section className="glass card">
        <div className="card-h"><h2>Accounts</h2></div>
        <div className="tablewrap"><table>
          <thead><tr><th>Account</th><th>Mode</th><th>Status</th><th>Adapter</th><th>Publish</th><th>Replies</th><th>DMs</th><th>Analytics</th><th>Actions</th></tr></thead>
          <tbody>{data.accounts.map(({ account: a, capabilities: c }) => (
            <tr key={a.id}>
              <td><strong>{platformLabel(a.platform)}</strong> @{a.handle} {a.demo && <DemoTag />}</td>
              <td><ModeTag mode={a.mode} /></td>
              <td><Status s={a.paused ? "paused" : a.status} />{!a.hasToken && a.mode !== "fixture" && <div className="faint" style={{ fontSize: 11 }}>no credentials yet</div>}</td>
              <td><Status s={c.status} /></td>
              <td>{yes(c.publish)}</td><td>{yes(c.commentReply)}</td><td className="faint">{c.dmReply.replace("_", " ")}</td><td>{yes(c.analytics)}</td>
              <td>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn sm" disabled={busy} onClick={() => run(() => api.patch(`/api/accounts/${a.id}`, { paused: !a.paused }), a.paused ? "Account resumed" : "Account paused; queued posts wait")}>{a.paused ? "Resume" : "Pause"}</button>
                  {a.status !== "connected" && <button className="btn sm primary" onClick={() => run(() => api.patch(`/api/accounts/${a.id}`, { reconnect: true }), "Reconnected")}>Reconnect</button>}
                  {a.mode === "fixture" && (
                    <select className="input" style={{ width: "auto", padding: "4px 8px" }} aria-label={`Failure injection for ${a.handle}`} value={a.fixtureBehavior} onChange={(e) => run(() => api.patch(`/api/accounts/${a.id}`, { fixtureBehavior: e.target.value }), "Fixture behavior set")}>
                      <option value="ok">Behaves normally</option><option value="fail">Rejects media</option><option value="timeout_once">Times out once</option><option value="rate_limit_once">429 once</option><option value="auth_expired">Token expired</option>
                    </select>
                  )}
                  {a.mode === "dry_run" && <button className="btn sm ghost" onClick={() => run(() => api.patch(`/api/accounts/${a.id}`, { mode: "live" }), "Live mode on")}>Go live</button>}
                </div>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
      <section className="glass card">
        <div className="card-h"><h2>Platform capability matrix</h2><span className="faint">verify in provider docs before going live</span></div>
        <div className="tablewrap"><table className="matrix">
          <thead><tr><th>Platform</th><th>Status</th><th>Publish</th><th>Formats</th><th>Comments</th><th>DMs</th><th>Analytics</th><th>Retention</th><th>Scheduling</th><th>Sandbox</th><th>Authorization</th><th>Quota</th></tr></thead>
          <tbody>{data.platforms.map(({ platform: p, capabilities: c }) => (
            <tr key={p}>
              <td><strong>{platformLabel(p)}</strong></td><td><Status s={c.status} /></td><td>{yes(c.publish)}</td><td className="faint">{c.mediaFormats.join("; ") || "—"}</td>
              <td>{c.commentRead ? (c.commentReply ? "read + reply" : "read") : "—"}</td><td>{c.dmReply.replace("_", " ")}</td><td>{yes(c.analytics)}</td><td>{yes(c.retentionMetrics)}</td><td>{c.scheduling}</td><td>{yes(c.sandbox)}</td>
              <td className="faint" style={{ minWidth: 220 }}>{c.authorization}</td><td className="faint" style={{ minWidth: 180 }}>{c.quota}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>
      <section className="glass card">
        <div className="card-h"><h2>Service ports</h2><span className="faint">swap any of these without touching the agents</span></div>
        <dl className="kv">{Object.entries(data.ports).map(([k, v]) => <><dt key={k}>{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt><dd key={k + "v"} className="mono">{v}</dd></>)}</dl>
      </section>
    </>
  );
}

export function JobsPage() {
  const [f, setF] = useState<Record<string, string | undefined>>({ page: "1" });
  const { data, error, loading } = useApi<JobsData>("/api/jobs", f, 2000);
  const { run } = useAction();
  return (
    <>
      <section className="hero"><div><div className="eyebrow">Operations</div><h1>Queues, retries and dead letters</h1><p>Every side effect runs as a job with a stable idempotency key. Failed and dead-lettered jobs can be replayed by an operator.</p></div>
        <select className="input" style={{ width: "auto" }} aria-label="Job status" value={f.status ?? ""} onChange={(e) => setF({ status: e.target.value || undefined, page: "1" })}>
          <option value="">All jobs</option><option value="queued">Queued</option><option value="running">Running</option><option value="failed">Failed and dead-lettered</option><option value="succeeded">Succeeded</option><option value="cancelled">Cancelled</option>
        </select>
      </section>
      <ErrorNote error={error} />
      <section className="glass card">
        {loading && !data ? <Loading /> : data && data.items.length === 0 ? <Empty title="No jobs" icon="queue">Jobs appear when campaigns run.</Empty> : data && (
          <div className="tablewrap"><table>
            <thead><tr><th>Job</th><th>Queue</th><th>Status</th><th>Attempts</th><th>Next run</th><th>Last error</th><th /></tr></thead>
            <tbody>{data.items.map((j) => (
              <tr key={j.id}>
                <td><span className="mono" style={{ fontSize: 12.5 }}>{j.type}</span><div className="faint mono" style={{ fontSize: 10.5 }}>{j.idempotencyKey}</div></td>
                <td className="faint">{j.queue}</td><td><Status s={j.status} /></td>
                <td><span className="num">{j.attempts}/{j.maxAttempts}</span><div className="faint" style={{ fontSize: 11 }}>{j.attemptsLog.map((a) => a.status.replace("_", " ")).join(" → ")}</div></td>
                <td className="faint">{j.status === "queued" ? ago(j.runAfter) : "—"}</td>
                <td className="muted" style={{ maxWidth: 300, fontSize: 12.5 }}>{j.lastError ?? "—"}</td>
                <td>{(j.status === "failed" || j.status === "dead" || j.status === "cancelled") && <button className="btn sm" onClick={() => run(() => api.post(`/api/jobs/${j.id}/replay`), "Replay queued")}>Replay</button>}{j.status === "queued" && <button className="btn sm ghost" onClick={() => run(() => api.post(`/api/jobs/${j.id}/cancel`), "Cancelled")}>Cancel</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {data && <Pager page={data.page} pages={data.pages} onPage={(p) => setF((x) => ({ ...x, page: String(p) }))} />}
      </section>
    </>
  );
}

export function ResearchPage() {
  const { data, error, loading } = useApi<ResearchData>("/api/research", undefined, 4000);
  if (error) return <ErrorNote error={error} />;
  return (
    <>
      <section className="hero"><div><div className="eyebrow">Research</div><h1>Sourced briefs, ready for the Content Engine</h1><p>Every claim in a brief points to a source with its URL, publisher and retrieval time. Imported text is treated as untrusted data.</p></div></section>
      {loading || !data ? <div className="glass card"><Loading /></div> : data.length === 0 ? <div className="glass card"><Empty title="No briefs yet" icon="research">Start a campaign or run the demo.</Empty></div> : (
        <div className="grid g2">
          {data.map(({ brief: b, campaign, sources }) => (
            <article key={b.id} className="glass card stack">
              <div className="row"><strong>{campaign?.name}</strong><DemoTag show={!!campaign?.demo} /><span className="spacer" /><span className="pill plain">v{b.version} · {Math.round(b.confidence * 100)}%</span></div>
              <p style={{ margin: 0 }}>{b.summary}</p>
              <div className="faint" style={{ fontSize: 12 }}>{sources.length} sources · {b.hypotheses.length} hypotheses · {ago(b.createdAt)}</div>
              <div className="stack" style={{ gap: 4 }}>{sources.slice(0, 4).map((s) => <a key={s.id} className="link" style={{ fontWeight: 500, fontSize: 13 }} href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a>)}</div>
              {campaign && <a className="btn sm" href={`#workflow/${campaign.id}/research`}>Open brief</a>}
            </article>
          ))}
        </div>
      )}
    </>
  );
}

export function CalendarPage() {
  const [platform, setPlatform] = useState("");
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - 1);
  const from = start.toISOString(), to = new Date(start.getTime() + 7 * 86400000).toISOString();
  const { data, error, loading } = useApi<CalendarData>("/api/calendar", { from, to, platform: platform || undefined }, 3000);
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 86400000));
  const color: Record<string, string> = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.color]));
  return (
    <>
      <section className="hero"><div><div className="eyebrow">Calendar · Asia/Dubai</div><h1>Scheduled and published posts</h1><p>One record per account. Each destination publishes and retries on its own.</p></div>
        <select className="input" style={{ width: "auto" }} aria-label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value)}><option value="">All platforms</option><PlatformOptions /></select>
      </section>
      <ErrorNote error={error} />
      {loading && !data ? <div className="glass card"><Loading /></div> : (
        <section className="cal">
          {days.map((d) => {
            const key = d.toISOString().slice(0, 10);
            const items = (data ?? []).filter((r) => (r.publication.publishedAt ?? r.publication.scheduledAt).slice(0, 10) === key);
            const today = new Date().toISOString().slice(0, 10) === key;
            return (
              <div key={key} className={`glass calday${today ? " today" : ""}`}>
                <div className="eyebrow">{d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</div>
                {items.length === 0 && <span className="faint" style={{ fontSize: 12 }}>—</span>}
                {items.map(({ publication: p, campaign, account }) => (
                  <a key={p.id} href={`#workflow/${p.campaignId}/distribution`} className="calpost" style={{ ["--agent" as string]: color[p.platform] ?? "var(--accent)", textDecoration: "none" }}>
                    <div className="row" style={{ gap: 4 }}><Status s={p.status} /></div>
                    <div>{platformLabel(p.platform)} @{account.handle}</div>
                    <div className="faint">{fmtTime(p.publishedAt ?? p.scheduledAt, false)} · {campaign?.name.slice(0, 28)}</div>
                  </a>
                ))}
              </div>
            );
          })}
        </section>
      )}
    </>
  );
}
