import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AixoPlan } from "../core/engine.js";
import { api, getTransport, setTransport } from "./api.js";
import { createBrowserTransport } from "./local-runtime.js";
import { AnalyticsPage, CalendarPage, IntegrationsPage, JobsPage, ResearchPage } from "./pages/analytics.js";
import { CampaignsPage, WorkflowPage } from "./pages/campaigns.js";
import { DemoPage } from "./pages/demo.js";
import { AssetsPage } from "./pages/assets.js";
import { CustomerPage } from "./pages/customer.js";
import { SettingsPage } from "./pages/settings.js";
import { NeuronField } from "./live.js";
import { CrmPage, InboxPage } from "./pages/inbox.js";
import { OverviewPage } from "./pages/overview.js";
import { ApprovalsPage, StudioPage } from "./pages/studio.js";
import { Icon, Modal, ToastProvider, useAction, useApi } from "./ui.js";
import { NAV } from "./nav.js";
import { HELP } from "./help.js";
import { CheckoutSimPage, PlansPage } from "./pages/plans.js";
import { ChecklistPage, ScreensPage } from "./pages/checklist.js";
import type { Me, OverviewData } from "./types.js";

declare global {
  interface Window { PULSE7_STATIC?: boolean }
}



function useHash() {
  const [hash, setHash] = useState(() => location.hash.slice(1) || "checklist");
  useEffect(() => {
    const f = () => setHash(location.hash.slice(1) || "checklist");
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return hash.split("/");
}

function useTheme() {
  const [theme, setTheme] = useState<string | null>(() => {
    try { return localStorage.getItem("pulse7-theme"); } catch { return null; }
  });
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    try { if (theme) localStorage.setItem("pulse7-theme", theme); } catch { /* ignore */ }
  }, [theme]);
  const dark = theme !== "light"; // dark is the default look
  return { dark, toggle: () => setTheme(dark ? "light" : "dark") };
}

function Aixo() {
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<AixoPlan | null>(null);
  const [listening, setListening] = useState(false);
  const { run, busy } = useAction();
  const preview = async (t = text) => {
    if (t.trim().length < 2) return;
    const r = await run(() => api.post<{ plan: AixoPlan }>("/api/aixo", { text: t, confirm: false }));
    if (r) {
      if (r.plan.kind === "navigate") {
        location.hash = r.plan.to;
        setText("");
      } else setPlan(r.plan);
    }
  };
  const confirm = async () => {
    if (!plan) return;
    const r = await run(() => api.post<{ executed: boolean; result?: { id?: string; campaign?: { id: string } } }>("/api/aixo", { text, confirm: true, plan }), "Done");
    setPlan(null);
    setText("");
    const id = r?.result?.campaign?.id ?? r?.result?.id;
    if (id && plan.kind !== "pause_campaign" && plan.kind !== "resume_campaign") location.hash = `workflow/${id}`;
  };
  type SR = { lang: string; interimResults: boolean; onresult: (e: { results: { 0: { transcript: string } }[] }) => void; onend: () => void; onerror: () => void; start: () => void };
  const SpeechRec = (window as unknown as { webkitSpeechRecognition?: new () => SR; SpeechRecognition?: new () => SR }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;
  const voice = () => {
    if (!SpeechRec) return;
    const r = new SpeechRec();
    r.lang = "en-US";
    r.interimResults = false;
    r.onresult = (e) => {
      const t = e.results[0][0].transcript;
      setText(t);
      void preview(t);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false); // microphone blocked or unavailable: fall back to typing
    setListening(true);
    try {
      r.start();
    } catch {
      setListening(false);
    }
  };
  return (
    <>
      <form className="aixo" onSubmit={(e) => { e.preventDefault(); void preview(); }} role="search">
        <span className="orb" aria-hidden="true" />
        <label htmlFor="aixo-input" className="faint" style={{ fontWeight: 600, fontSize: 12 }}>AIXO</label>
        <input id="aixo-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="“Hey AIXO, draft next week’s logistics campaign”" autoComplete="off" />
        {SpeechRec && <button type="button" className="iconbtn" onClick={voice} aria-label={listening ? "Listening" : "Speak a command"} aria-pressed={listening}><Icon name="mic" size={16} /></button>}
        <button className="btn primary sm" disabled={busy || text.trim().length < 2}>Preview</button>
      </form>
      {plan && (
        <Modal title="AIXO action preview" onClose={() => setPlan(null)}>
          <div className="stack">
            <p style={{ margin: 0 }}>{plan.summary}</p>
            {"input" in plan && <pre className="code">{JSON.stringify(plan.input, null, 2)}</pre>}
            {"suggestions" in plan && (
              <div className="row">{plan.suggestions.map((s) => <button key={s} className="btn sm" onClick={() => { setText(s); setPlan(null); void preview(s); }}>{s}</button>)}</div>
            )}
            <div className="muted" style={{ fontSize: 12 }}>External writes: {plan.externalWrites.length ? plan.externalWrites.join(", ") : "none. Publishing still needs approval."}</div>
            {plan.kind !== "unknown" && (
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button className="btn" onClick={() => setPlan(null)}>Cancel</button>
                <button className="btn primary" onClick={confirm} disabled={busy}>Confirm</button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [opts, setOpts] = useState<{ userId: string; name: string; role: string; workspace: string }[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    getTransport().loginOptions().then(setOpts).catch((e) => setErr(String(e.message ?? e)));
  }, []);
  return (
    <div className="login">
      <div className="glass">
        <div className="row"><div className="logo" style={{ margin: 0 }}>P7</div><div><h1>Pulse7</h1><div className="muted">by Intelsity · seven agents, one growth loop</div></div></div>
        <p className="muted" style={{ margin: 0 }}>Development sign-in. In Intelsity AI Office this uses your existing SSO session. Pick a role to see what it can do.</p>
        {err && <div role="alert" className="pill bad">{err}</div>}
        <div className="stack">
          {opts.map((o) => (
            <button key={o.userId} className="persona" onClick={async () => { await getTransport().login(o.userId); onDone(); }}>
              <span className="avatar">{o.name.split(" ").map((p) => p[0]).join("")}</span>
              <span className="stack" style={{ gap: 0 }}><strong>{o.name}</strong><span className="faint">{o.role.replace("_", " ")} · {o.workspace}</span></span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Shell() {
  const route = useHash();
  const [page, a1, a2] = route;
  const theme = useTheme();
  const [moreOpen, setMoreOpen] = useState(false);
  const me = useApi<Me>("/api/me", undefined, 0);
  const ov = useApi<OverviewData>(me.data ? "/api/overview" : null, undefined, 4000);
  const [authed, setAuthed] = useState(true);
  useEffect(() => {
    if (me.error?.code === "unauthenticated") setAuthed(false);
  }, [me.error]);
  const users = useApi<{ userId: string; name: string; role: string; workspace: string }[]>(null);
  const [personas, setPersonas] = useState<{ userId: string; name: string; role: string; workspace: string }[]>([]);
  useEffect(() => { getTransport().loginOptions().then(setPersonas).catch(() => {}); }, []);
  void users;
  if (!authed) return <Login onDone={() => { setAuthed(true); me.reload(); location.reload(); }} />;
  const badge = (id: string) => (id === "approvals" ? ov.data?.kpis.reviewQueue : id === "jobs" ? ov.data?.kpis.failedActions : 0) || 0;
  const switchUser = async (id: string) => { await getTransport().login(id); location.reload(); };
  const view = (() => {
    switch (page) {
      case "campaigns": return <CampaignsPage />;
      case "workflow": return <WorkflowPage id={a1} stage={a2} />;
      case "research": return <ResearchPage />;
      case "studio": return <StudioPage campaignId={a1} />;
      case "calendar": return <CalendarPage />;
      case "approvals": return <ApprovalsPage />;
      case "inbox": return <InboxPage />;
      case "analytics": return <AnalyticsPage />;
      case "crm": return <CrmPage />;
      case "integrations": return <IntegrationsPage />;
      case "jobs": return <JobsPage />;
      case "demo": return <DemoPage />;
      case "customer": return <CustomerPage />;
      case "assets": return <AssetsPage campaignId={a1} />;
      case "settings": return <SettingsPage />;
      case "plans": return <PlansPage />;
      case "checkout-sim": return <CheckoutSimPage sessionId={a1 ?? ""} />;
      case "screens": return <ScreensPage nav={NAV} />;
      case "overview": return <OverviewPage me={me.data} />;
      default: return <ChecklistPage />;
    }
  })();
  const current = page === "workflow" ? "campaigns" : page || "checklist";
  const help = HELP[page || "checklist"] ?? HELP.checklist;
  const mainItems = NAV.filter((n) => n.mobileMain);
  return (
    <div className="shell">
      <NeuronField />
      <nav className="rail" aria-label="Main">
        <div className="logo" aria-hidden="true">P7</div>
        <div className="rail-inner">
          {NAV.map((n) => (
            <a key={n.id} className="navbtn" href={`#${n.id}`} aria-current={current === n.id ? "page" : undefined} aria-label={n.label}>
              <span className="tile" style={{ ["--tile" as string]: n.tile }}><Icon name={n.icon} size={18} /></span>
              <span className="tip">{n.label}</span>
              {badge(n.id) > 0 && <span className="badge">{badge(n.id)}</span>}
            </a>
          ))}
        </div>
      </nav>
      <nav className="tabbar" aria-label="Main (phone)">
        {mainItems.map((n) => (
          <a key={n.id} href={`#${n.id}`} className="tab" aria-current={current === n.id ? "page" : undefined}>
            <span className="tile" style={{ ["--tile" as string]: n.tile }}><Icon name={n.icon} size={18} /></span>
            <span>{n.label}</span>
            {badge(n.id) > 0 && <span className="badge">{badge(n.id)}</span>}
          </a>
        ))}
        <button className="tab" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
          <span className="tile" style={{ ["--tile" as string]: "linear-gradient(145deg,#f6f2ea,#a8a3b5)" }}><Icon name="queue" size={18} /></span>
          <span>More</span>
        </button>
      </nav>
      {moreOpen && (
        <div className="moresheet-back" onClick={() => setMoreOpen(false)}>
          <div className="moresheet" role="dialog" aria-label="All sections" onClick={(e) => e.stopPropagation()}>
            <div className="grab" aria-hidden="true" />
            <div className="moregrid">
              {NAV.map((n) => (
                <a key={n.id} href={`#${n.id}`} className="tab" aria-current={current === n.id ? "page" : undefined} onClick={() => setMoreOpen(false)}>
                  <span className="tile" style={{ ["--tile" as string]: n.tile }}><Icon name={n.icon} size={20} /></span>
                  <span>{n.label}</span>
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
      <main className="main">
        <header className="topbar">
          <div className="title">
            <div className="brandname"><b>Pulse7</b> by Intelsity <span className="faint">·</span> <span>{me.data?.workspace.name ?? "…"}</span> {getTransport().mode === "browser" && <span className="tag-demo">Browser demo</span>}</div>
          </div>
          <Aixo />
          <button className="iconbtn" onClick={theme.toggle} aria-label={theme.dark ? "Switch to light theme" : "Switch to dark theme"}><Icon name={theme.dark ? "sun" : "moon"} size={16} /></button>
          {me.data && (
            <div className="userchip">
              <span className="avatar" aria-hidden="true">{me.data.user.name.split(" ").map((p) => p[0]).join("")}</span>
              <label htmlFor="user-switch" className="faint" style={{ position: "absolute", left: -9999 }}>Signed in as</label>
              <select id="user-switch" value={me.data.user.id} onChange={(e) => switchUser(e.target.value)}>
                {personas.map((p) => <option key={p.userId} value={p.userId}>{p.name} · {p.role.replace("_", " ")}{p.workspace.includes("Northwind") ? " (other tenant)" : ""}</option>)}
              </select>
            </div>
          )}
        </header>
        <section className="helpnote" aria-label="About this screen">
          <div><b>What this screen does:</b> {help.what}</div>
          <div><b>What to do here:</b> {help.todo}</div>
        </section>
        {view}
      </main>
    </div>
  );
}

if (window.PULSE7_STATIC) setTransport(createBrowserTransport());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <Shell />
    </ToastProvider>
  </StrictMode>,
);
