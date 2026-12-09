import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import type { AnalyticsData, CalendarData, InboxData, IntegrationsData, OverviewData } from "../types.js";
import { Icon, MoneyList, Status, fmtNum, fmtTime, platformLabel, useAction, useApi } from "../ui.js";

/** Two customer views: the follower's experience on a phone (driven by the real engine) and the client's results portal. */
export function CustomerPage() {
  const [tab, setTab] = useState<"follower" | "client">("follower");
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Customer experience</div><h1>See it through your customer’s eyes</h1><p>The follower view runs on the real engine: send a comment as a customer and watch the agents reply and book. The client view is the simple results page your business customers see.</p></div>
        <div className="row" role="tablist" aria-label="Customer views">
          <button role="tab" aria-selected={tab === "follower"} className={`btn${tab === "follower" ? " primary" : ""}`} onClick={() => setTab("follower")}>Follower on a phone</button>
          <button role="tab" aria-selected={tab === "client"} className={`btn${tab === "client" ? " primary" : ""}`} onClick={() => setTab("client")}>Client results portal</button>
        </div>
      </section>
      {tab === "follower" ? <Follower /> : <ClientPortal />}
    </>
  );
}

function Follower() {
  const integ = useApi<IntegrationsData>("/api/integrations", undefined, 0);
  const cal = useApi<CalendarData>("/api/calendar", { from: new Date(Date.now() - 30 * 86400000).toISOString(), to: new Date(Date.now() + 30 * 86400000).toISOString() }, 4000);
  const accounts = (integ.data?.accounts ?? []).filter((a) => a.account.mode === "fixture" && a.account.demo);
  const [accountId, setAccountId] = useState<string>("");
  const [handle] = useState(() => `customer.${Math.random().toString(36).slice(2, 6)}`);
  const [text, setText] = useState("DEMO, we ship about 60 parcels a day");
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [slots, setSlots] = useState<string[]>([]);
  const [booked, setBooked] = useState<string | null>(null);
  const { run, busy } = useAction();
  const acct = accounts.find((a) => a.account.id === accountId) ?? accounts.find((a) => a.account.platform === "instagram") ?? accounts[0];
  const pub = (cal.data ?? []).filter((r) => r.publication.accountId === acct?.account.id && r.publication.status === "published").sort((a, b) => (b.publication.publishedAt ?? "").localeCompare(a.publication.publishedAt ?? ""))[0];
  const conv = useApi<InboxData>(sentAt ? "/api/inbox" : null, { handle }, 800);
  const thread = conv.data?.items[0];
  const out = thread?.messages.filter((m) => m.direction === "outbound") ?? [];
  const sentReply = out.find((m) => m.status === "sent");
  const pending = out.find((m) => m.status === "draft" || m.status === "approved");
  const leadId = thread?.lead?.id;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { scroller.current?.scrollTo({ top: 1e6, behavior: "smooth" }); }, [thread?.messages.length, slots.length, booked]);
  useEffect(() => {
    if (sentReply && leadId && !slots.length && !booked) api.get<{ slots: string[] }>("/api/slots").then((r) => setSlots(r.slots.slice(0, 3))).catch(() => {});
  }, [sentReply?.id, leadId]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    if (!acct) return;
    const r = await run(() => api.post("/api/inbox/simulate", { accountId: acct.account.id, publicationId: pub?.publication.id ?? null, kind: "comment", handle, text }));
    if (r) setSentAt(Date.now());
  };
  const book = async (slot: string) => {
    if (!leadId) return;
    const r = await run(() => api.post<{ meeting: { slotStart: string } }>(`/api/leads/${leadId}/book`, { slotStart: slot }), "Meeting confirmed");
    if (r) setBooked(r.meeting.slotStart);
  };
  const steps = [
    { label: "Customer sees the post", done: !!acct },
    { label: "Comments on it", done: !!sentAt },
    { label: "Engagement agent reads intent", done: !!thread?.conversation.intent },
    { label: "Reply arrives with a link", done: !!sentReply },
    { label: "Lead created in CRM", done: !!leadId },
    { label: "Meeting booked", done: !!booked },
  ];
  const thumb = undefined as string | undefined;
  void thumb;
  return (
    <div className="split">
      <section className="glass card" style={{ display: "grid", placeItems: "center", padding: 24 }}>
        <div className="cphone" aria-label={`Customer phone on ${acct ? platformLabel(acct.account.platform) : "a platform"}`}>
          <div className="media">
            <div className="appbar"><span>{acct ? platformLabel(acct.account.platform) : "…"}</span><span style={{ opacity: 0.8 }}>@{acct?.account.handle}</span></div>
            {pub ? (
              <div style={{ position: "absolute", inset: 0, display: "grid", alignContent: "end", padding: 16 }}>
                <div style={{ font: "900 64px var(--font-display)", color: "rgba(255,255,255,0.25)", position: "absolute", top: 50, left: 14 }} className="num">01</div>
                <div style={{ background: "rgba(26,20,36,0.62)", color: "#fff", borderRadius: 12, padding: 10, font: "800 15px/1.25 var(--font-display)" }}>3 shipping mistakes costing your business thousands every month</div>
              </div>
            ) : (
              <div className="empty" style={{ color: "#fff", height: "100%", justifyContent: "center" }}>Run the demo first so there is a post to comment on.</div>
            )}
          </div>
          <div className="thread" ref={scroller}>
            {!sentAt && <div className="faint" style={{ fontSize: 12, textAlign: "center" }}>You are @{handle}. Comment on the post below.</div>}
            {thread?.messages.map((m) => (
              m.direction === "inbound"
                ? <div key={m.id} className="bubble in" dir="auto"><b>@{handle}</b> {m.text}</div>
                : m.status === "sent" ? <div key={m.id} className="bubble out" dir="auto"><b>@{acct?.account.handle}</b> {m.text}</div> : null
            ))}
            {sentAt && !sentReply && !pending && thread?.conversation.status !== "escalated" && <div className="typing" aria-label="Brand is typing"><i /><i /><i /></div>}
            {pending && <div className="faint" style={{ fontSize: 12 }}>The brand’s team is reviewing a reply (assisted mode). Approve it in Social Inbox.</div>}
            {thread?.conversation.status === "escalated" && <div className="faint" style={{ fontSize: 12 }}>A person from the brand will answer this one.</div>}
            {thread?.conversation.status === "suppressed" && <div className="faint" style={{ fontSize: 12 }}>You’ve opted out. The brand won’t contact you again.</div>}
            {slots.length > 0 && !booked && (
              <div className="bubble out" style={{ display: "grid", gap: 6 }}>
                <b>Pick a time for your walkthrough</b>
                {slots.map((s) => <button key={s} className="btn sm" disabled={busy} onClick={() => book(s)}>{fmtTime(s)}</button>)}
              </div>
            )}
            {booked && <div className="bubble out" style={{ borderColor: "var(--good)" }}>✅ <b>You’re booked</b> for {fmtTime(booked)}. A calendar invite is on its way.</div>}
          </div>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label htmlFor="c-text" style={{ position: "absolute", left: -9999 }}>Comment</label>
            <input id="c-text" value={text} onChange={(e) => setText(e.target.value)} dir="auto" disabled={!!sentAt} />
            <button className="btn primary sm" disabled={busy || !!sentAt || !acct}><Icon name="send" size={14} /></button>
          </form>
        </div>
      </section>
      <aside className="stack">
        <section className="glass card stack">
          <div className="card-h"><h2>Try it as a customer</h2>{sentAt && <button className="btn sm" onClick={() => location.reload()}>New customer</button>}</div>
          <div className="field"><label htmlFor="c-plat">Platform</label>
            <select id="c-plat" className="input" value={acct?.account.id ?? ""} onChange={(e) => setAccountId(e.target.value)} disabled={!!sentAt}>
              {accounts.map((a) => <option key={a.account.id} value={a.account.id}>{platformLabel(a.account.platform)} @{a.account.handle}</option>)}
            </select>
          </div>
          <div className="row">{["DEMO, we ship about 60 parcels a day", "How much for 100 shipments a week?", "كم السعر لـ ١٠٠ شحنة؟", "My parcel never arrived", "stop"].map((t) => <button key={t} className="btn sm" disabled={!!sentAt} onClick={() => setText(t)} dir="auto">{t}</button>)}</div>
          <p className="faint" style={{ margin: 0, fontSize: 13 }}>TikTok and Pinterest have no reply API, so comments there go to a person. Try Instagram or X for an instant reply.</p>
        </section>
        <section className="glass card">
          <div className="card-h"><h2>What just happened</h2></div>
          <div className="steps">{steps.map((s, i) => <div key={s.label} className="stepi" data-done={s.done}><span className="n">{s.done ? "✓" : i + 1}</span><strong style={{ fontSize: 13.5 }}>{s.label}</strong><span /></div>)}</div>
          {thread?.conversation.intent && <div className="row" style={{ marginTop: 10 }}><span className="pill accent">{thread.conversation.intent.replace("_", " ")} · {Math.round((thread.conversation.intentConfidence ?? 0) * 100)}%</span><Status s={thread.conversation.status} /></div>}
        </section>
      </aside>
    </div>
  );
}

function ClientPortal() {
  const ov = useApi<OverviewData>("/api/overview", undefined, 3000);
  const an = useApi<AnalyticsData>("/api/analytics", undefined, 5000);
  const cal = useApi<CalendarData>("/api/calendar", undefined, 5000);
  const k = ov.data?.kpis;
  const report = an.data?.reports[0];
  const top = report?.byPlatform.slice().sort((a, b) => (b.views ?? 0) - (a.views ?? 0))[0];
  const upcoming = (cal.data ?? []).filter((r) => r.publication.status === "scheduled").slice(0, 4);
  return (
    <>
      <section className="glass card" style={{ background: "linear-gradient(120deg, rgba(255,181,71,0.18), rgba(255,92,157,0.12) 50%, transparent), var(--glass)" }}>
        <div className="row"><span className="avatar" style={{ width: 44, height: 44 }}>DD</span><div><h2>Dune &amp; Dock Logistics</h2><div className="faint">Your social results this week · prepared by Pulse7</div></div><span className="spacer" /><span className="livebadge">Agents working</span></div>
      </section>
      <section className="kpis">
        <div className="glass bigcard"><span className="faint">Posts live</span><span className="v">{k?.publishedPosts ?? "—"}</span><span className="faint" style={{ fontSize: 12 }}>across 6 platforms</span></div>
        <div className="glass bigcard"><span className="faint">People reached</span><span className="v">{fmtNum(report?.engagement.views ?? null)}</span><span className="faint" style={{ fontSize: 12 }}>video views</span></div>
        <div className="glass bigcard"><span className="faint">New leads</span><span className="v">{k?.qualifiedLeads ?? "—"}</span><span className="faint" style={{ fontSize: 12 }}>asked for a demo or a price</span></div>
        <div className="glass bigcard"><span className="faint">Meetings booked</span><span className="v">{k?.bookedMeetings ?? "—"}</span><span className="faint" style={{ fontSize: 12 }}>in your calendar</span></div>
        <div className="glass bigcard"><span className="faint">Pipeline</span><span className="v" style={{ fontSize: 26 }}>{k ? <MoneyList items={k.pipeline} empty="—" /> : "—"}</span><span className="faint" style={{ fontSize: 12 }}>open opportunities</span></div>
      </section>
      <div className="grid g3">
        <section className="glass card stack"><h2>Best performer</h2>{top ? <><div className="bigcard" style={{ padding: 0 }}><span className="v">{platformLabel(top.platform)}</span></div><span className="muted">{fmtNum(top.views)} views · {top.engagementRate ?? "—"}% engagement</span></> : <span className="faint">Results appear after your first posts go live.</span>}</section>
        <section className="glass card stack"><h2>Needs your OK</h2><span className="bigcard" style={{ padding: 0 }}><span className="v">{k?.reviewQueue ?? 0}</span></span><span className="muted">posts or replies waiting for approval</span><a className="btn sm" href="#approvals">Review now</a></section>
        <section className="glass card stack"><h2>Coming up</h2>{upcoming.length ? upcoming.map((u) => <div key={u.publication.id} className="row" style={{ fontSize: 13 }}><Status s="scheduled" label={platformLabel(u.publication.platform)} /><span className="faint">{fmtTime(u.publication.scheduledAt)}</span></div>) : <span className="faint">Nothing scheduled. Your next campaign will show here.</span>}</section>
      </div>
      {an.data?.experiments[0] && <section className="glass card"><h2>What we’ll try next</h2><p style={{ marginBottom: 0 }}>{an.data.experiments[0].hypothesis}</p></section>}
    </>
  );
}
