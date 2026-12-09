import { api } from "../api.js";
import { LiveFlow } from "../live.js";
import type { Me, OverviewData } from "../types.js";
import { AGENT_ICON, DemoTag, Empty, ErrorNote, Icon, Loading, MoneyList, Stat, Status, ago, fmtDur, useAction, useApi } from "../ui.js";

function greeting() {
  const h = Number(new Date().toLocaleString("en-GB", { timeZone: "Asia/Dubai", hour: "2-digit", hour12: false }));
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function OverviewPage({ me }: { me: Me | null }) {
  const { data, error, loading } = useApi<OverviewData>("/api/overview", undefined, 1500);
  const { run } = useAction();
  if (error) return <ErrorNote error={error} />;
  if (loading || !data) return <div className="glass card"><Loading rows={6} /></div>;
  const k = data.kpis;
  return (
    <>
      <section className="hero">
        <div>
          <div className="eyebrow">Social AI · Asia/Dubai</div>
          <h1>{greeting()}{me ? `, ${me.user.name.split(" ")[0]}` : ""}</h1>
          <p>Seven agents turn a campaign brief into approved posts, answer the people who reply, and hand qualified leads to your calendar.</p>
        </div>
        <div className="row">
          <a className="btn" href="#campaigns"><Icon name="megaphone" size={16} />New campaign</a>
          <a className="btn primary" href="#demo"><Icon name="play" size={16} />Run demo</a>
        </div>
      </section>

      <section className="kpis" aria-label="Key numbers">
        <Stat k="Active jobs" v={k.activeJobs} icon="queue" />
        <Stat k="Failed actions" v={k.failedActions} icon="alert" attention={k.failedActions > 0} hint="Failed or dead-lettered jobs plus failed destinations" />
        <Stat k="Review queue" v={k.reviewQueue} icon="check" hint="Pending approvals, drafted replies and escalations" />
        <Stat k="Scheduled posts" v={k.scheduledPosts} icon="calendar" />
        <Stat k="Qualified leads" v={k.qualifiedLeads} icon="users" />
        <Stat k="Booked meetings" v={k.bookedMeetings} icon="calendar" />
        <Stat k="Attributed pipeline" v={<MoneyList items={k.pipeline} empty="0" />} icon="coins" hint="Open opportunity value from social leads, per currency. Collected revenue is shown separately in CRM." />
      </section>

      <section className="glass flowcard" aria-label="Live pipeline">
        <div className="card-h"><h2>Live pipeline</h2><span className="livebadge">{k.activeJobs ? `${k.activeJobs} jobs running` : "Agents listening"}</span></div>
        <LiveFlow agents={data.agents.map((a) => ({ key: a.key, name: a.name, color: a.color, active: a.active }))} />
      </section>

      <section aria-label="Agents">
        <div className="card-h"><h2>The seven agents</h2><span className="faint">42 capabilities · hand off left to right</span></div>
        <div className="agents">
          {data.agents.map((a, i) => (
            <article key={a.key} className="agent" style={{ ["--agent" as string]: a.color }}>
              <div className="row">
                <div className="glyph"><Icon name={AGENT_ICON[a.key]} /></div>
                <div className="stack" style={{ gap: 0 }}>
                  <span className="idx">0{i + 1}</span>
                  <span className="name">{a.name}</span>
                </div>
                <span className="spacer" />
                <span className={`pulse${a.active ? " on" : ""}`} title={a.active ? "Working" : "Idle"} />
              </div>
              <div className="skills">{a.skills.map((s) => <span key={s}>{s}</span>)}</div>
              <div className="foot">
                <span><b className="num">{a.active}</b> active</span>
                <span><b className="num">{a.completed}</b> done</span>
                {a.failed > 0 && <span style={{ color: "var(--bad)" }}><b className="num">{a.failed}</b> failed</span>}
                <span className="spacer" />
                <span className="faint" title={a.lastRun?.stage}>{a.lastRun ? `${ago(a.lastRun.at)} · ${fmtDur(a.lastRun.durationMs)}` : "no runs yet"}</span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <div className="split">
        <section className="glass card">
          <div className="card-h"><h2>Campaigns</h2><a className="link" href="#campaigns">All campaigns</a></div>
          {data.campaigns.length === 0 ? (
            <Empty title="No campaigns yet" icon="megaphone">Create one from Campaigns, or run the demo to watch all seven agents work on fixture accounts.</Empty>
          ) : (
            <div className="tablewrap">
              <table>
                <thead><tr><th>Campaign</th><th>State</th><th>Current step</th><th>Updated</th></tr></thead>
                <tbody>
                  {data.campaigns.map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => (location.hash = `workflow/${c.id}`)}>
                      <td><a className="link" href={`#workflow/${c.id}`}>{c.name}</a> <DemoTag show={c.demo} /></td>
                      <td><Status s={c.paused ? "paused" : c.state} /></td>
                      <td className="muted">{c.currentStep ?? "—"}</td>
                      <td className="faint">{ago(c.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.failedJobs.length > 0 && (
            <>
              <div className="divider" />
              <h3 style={{ margin: "8px 0" }}>Failed actions</h3>
              {data.failedJobs.map((j) => (
                <div key={j.id} className="row" style={{ padding: "6px 0" }}>
                  <Status s={j.status} /> <span className="mono">{j.type}</span> <span className="muted" style={{ flex: 1, minWidth: 0 }}>{j.lastError}</span>
                  <button className="btn sm" onClick={() => run(() => api.post(`/api/jobs/${j.id}/replay`), "Replay queued")}>Replay</button>
                </div>
              ))}
            </>
          )}
        </section>
        <section className="glass card">
          <div className="card-h"><h2>Activity</h2><a className="link" href="#jobs">Operations</a></div>
          {data.recentEvents.length === 0 ? <Empty title="Quiet so far">Agent actions, approvals and replies appear here with who did them.</Empty> : (
            <div className="timeline">
              {data.recentEvents.map((e) => (
                <div key={e.id} className="tl">
                  <span className="dot" style={{ background: e.actor.includes("agent") || e.actor.includes("Scheduler") ? "var(--info)" : "var(--accent)" }} />
                  <span><b>{e.action.replace(/[._]/g, " ")}</b> <span className="faint">· {e.actor}</span> {e.demo && <DemoTag />}</span>
                  <span className="faint">{ago(e.createdAt)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
