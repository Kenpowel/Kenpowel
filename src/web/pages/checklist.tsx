import { useState } from "react";
import type { OverviewData } from "../types.js";
import { HELP } from "../help.js";
import { Icon, Loading, useApi, type IconName } from "../ui.js";
import type { NavItem } from "../nav.js";

interface Task { id: string; text: string; go: string; label: string; count?: number }

function readDone(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem("pulse7-checklist") ?? "{}"); } catch { return {}; }
}

/** Admin start page: daily, weekly and monthly tasks in plain English, each with a button to the right screen. */
export function ChecklistPage() {
  const { data } = useApi<OverviewData>("/api/overview", undefined, 4000);
  const [done, setDone] = useState<Record<string, string>>(readDone);
  const period = (kind: string) => { const d = new Date(); return kind === "daily" ? d.toISOString().slice(0, 10) : kind === "weekly" ? `${d.getUTCFullYear()}-w${Math.ceil(((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)}` : d.toISOString().slice(0, 7); };
  const toggle = (kind: string, id: string) => {
    const key = `${id}@${period(kind)}`;
    const next = { ...done };
    if (next[key]) delete next[key]; else next[key] = new Date().toISOString();
    setDone(next);
    try { localStorage.setItem("pulse7-checklist", JSON.stringify(next)); } catch { /* fine */ }
  };
  if (!data) return <div className="glass card"><Loading rows={6} /></div>;
  const k = data.kpis;
  const groups: { kind: string; title: string; tasks: Task[] }[] = [
    { kind: "daily", title: "Every day", tasks: [
      { id: "approve", text: "Approve or reject posts waiting for you", go: "#approvals", label: "Open approvals", count: k.reviewQueue },
      { id: "inbox", text: "Answer comments the agents passed to a person", go: "#inbox", label: "Open social inbox" },
      { id: "failed", text: "Check nothing failed overnight", go: "#jobs", label: "Open operations", count: k.failedActions },
      { id: "leads", text: "Look at new leads and book their meetings", go: "#crm", label: "Open CRM", count: k.qualifiedLeads },
    ] },
    { kind: "weekly", title: "Every week", tasks: [
      { id: "calendar", text: "Check next week's posts on the calendar", go: "#calendar", label: "Open calendar", count: k.scheduledPosts },
      { id: "analytics", text: "Read the results and accept a test for next week", go: "#analytics", label: "Open analytics" },
      { id: "campaign", text: "Start next week's campaign", go: "#campaigns", label: "Open campaigns" },
      { id: "kit", text: "Download the publishing kit for any manual posts", go: "#assets", label: "Open publishing kit" },
    ] },
    { kind: "monthly", title: "Every month", tasks: [
      { id: "pricing", text: "Review plans, prices and new subscribers", go: "#plans", label: "Open plans & pricing" },
      { id: "brand", text: "Update brand rules: allowed claims and banned phrases", go: "#settings", label: "Open settings" },
      { id: "accounts", text: "Check every social account is connected", go: "#integrations", label: "Open integrations" },
    ] },
  ];
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Today's checklist · {new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Dubai" })}</div><h1>Here's what needs you today</h1><p>Tick each task when it's done. Ticks reset every day, week or month.</p></div>
        <a className="btn" href="#overview"><Icon name="home" size={16} />Go to overview</a>
      </section>
      <div className="grid g3">
        {groups.map((g) => (
          <section key={g.kind} className="glass card stack">
            <h2>{g.title}</h2>
            {g.tasks.map((t) => {
              const isDone = !!done[`${t.id}@${period(g.kind)}`];
              return (
                <div key={t.id} className={`task${isDone ? " done" : ""}`}>
                  <label className="row" style={{ alignItems: "flex-start", flex: 1, minWidth: 0 }}>
                    <input type="checkbox" checked={isDone} onChange={() => toggle(g.kind, t.id)} aria-label={`Mark done: ${t.text}`} />
                    <span>{t.text}{t.count ? <span className="pill accent" style={{ marginLeft: 8 }}>{t.count}</span> : null}</span>
                  </label>
                  <a className="btn sm" href={t.go}>{t.label}</a>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </>
  );
}

export function ScreensPage({ nav }: { nav: NavItem[] }) {
  return (
    <>
      <section className="hero"><div><div className="eyebrow">Screen library</div><h1>Every screen, and what it's for</h1><p>{nav.length} screens. Press Open to go straight there.</p></div></section>
      <section className="grid g3">
        {nav.map((n) => (
          <article key={n.id} className="glass card stack">
            <div className="row"><span className="tile" style={{ ["--tile" as string]: n.tile }}><Icon name={n.icon as IconName} size={18} /></span><h2>{n.label}</h2></div>
            <p className="muted" style={{ margin: 0 }}>{HELP[n.id]?.what}</p>
            <p className="faint" style={{ margin: 0, fontSize: 13 }}>{HELP[n.id]?.todo}</p>
            <a className="btn sm" href={`#${n.id}`} style={{ alignSelf: "flex-start" }}>Open</a>
          </article>
        ))}
      </section>
    </>
  );
}
