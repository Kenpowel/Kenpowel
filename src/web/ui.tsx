import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, api, getTransport } from "./api.js";

// ---------------------------------------------------------------- data hooks
export function useApi<T>(path: string | null, query?: Record<string, string | undefined>, poll = 2000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const key = path + JSON.stringify(query ?? {});
  const keyRef = useRef(key);
  keyRef.current = key;
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api.get<T>(path, query);
      if (keyRef.current === key) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (keyRef.current === key) setError(e instanceof ApiError ? e : new ApiError("internal", String(e), 500));
    } finally {
      if (keyRef.current === key) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    setLoading(true);
    void load();
    const t = poll ? setInterval(() => document.visibilityState === "visible" && load(), poll) : null;
    const unsub = getTransport().subscribe?.(() => void load());
    return () => {
      if (t) clearInterval(t);
      unsub?.();
    };
  }, [load, poll]);
  return { data, error, loading, reload: load };
}

// ---------------------------------------------------------------- toasts
interface Toast { id: number; text: string; err: boolean }
const ToastCtx = createContext<(text: string, err?: boolean) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, err = false) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-3), { id, text, err }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), err ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={t.err ? "err" : ""}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Run a mutation with toast feedback; returns the result or null on error. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, ok?: string | ((r: T) => string)): Promise<T | null> => {
      setBusy(true);
      try {
        const r = await fn();
        if (ok) toast(typeof ok === "function" ? ok(r) : ok);
        return r;
      } catch (e) {
        const msg = e instanceof ApiError ? e.message + (e.details?.suggestions ? ` Next free: ${(e.details.suggestions as string[]).map((s) => fmtTime(s)).join(", ")}` : "") : String(e);
        toast(msg, true);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { run, busy };
}

// ---------------------------------------------------------------- formatting
const TZ = "Asia/Dubai";
export function fmtTime(iso: string | null | undefined, withDate = true) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", ...(withDate ? { day: "numeric", month: "short" } : {}) }) + " GST";
}
export function ago(iso: string | null | undefined) {
  if (!iso) return "—";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 0) return `in ${fmtDur(-s * 1000)}`;
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
export function fmtDur(ms: number | null | undefined) {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 60000)}m`;
}
export function fmtNum(n: number | null | undefined) {
  return n === null || n === undefined ? "—" : new Intl.NumberFormat("en-US", { notation: n > 99999 ? "compact" : "standard" }).format(n);
}
export function fmtMoney(minor: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(0)} ${currency}`;
  }
}
export function MoneyList({ items, empty = "—" }: { items: { currency: string; minor: number }[]; empty?: string }) {
  if (!items.length) return <span className="faint">{empty}</span>;
  return <span className="num">{items.map((m) => fmtMoney(m.minor, m.currency)).join(" · ")}</span>;
}

// ---------------------------------------------------------------- atoms
const TONE: Record<string, string> = {
  done: "good", succeeded: "good", published: "good", approved: "good", sent: "good", replied: "good", confirmed: "good", connected: "good", accepted: "good", applied: "good", qualified: "good", meeting_booked: "good", pass: "good", created: "good", verified_live: "good",
  running: "info", queued: "info", publishing: "info", scheduled: "info", researching: "info", writing: "info", producing: "info", open: "info", draft: "info", proposed: "info", new: "info", fixture: "info", dry_run: "info",
  awaiting_approval: "warn", pending: "warn", awaiting_reply_approval: "warn", unknown: "warn", partially_failed: "warn", warn: "warn", escalated: "warn", pending_finance_approval: "warn", implemented_unverified: "warn", low_sample: "warn", moderate: "info", adequate: "good", paused: "warn",
  failed: "bad", dead: "bad", rejected: "bad", invalidated: "bad", expired: "bad", fail: "bad", blocked: "bad", suppressed: "bad", cancelled: "plain", archived: "plain", idle: "plain", planned: "plain", provider_blocked: "bad", unqualified: "plain", closed: "plain",
};
export function Status({ s, label }: { s: string; label?: string }) {
  return <span className={`pill ${TONE[s] ?? ""}`}>{label ?? s.replace(/_/g, " ")}</span>;
}
export function DemoTag({ show = true }: { show?: boolean }) {
  return show ? <span className="tag-demo" title="Demo data from fixture providers; nothing was posted to a real account">Demo</span> : null;
}
export function ModeTag({ mode }: { mode: string }) {
  if (mode === "fixture") return <span className="tag-demo">Fixture</span>;
  if (mode === "live") return <span className="tag-live">Live</span>;
  return <span className="pill info plain">Dry run</span>;
}
export function Stat({ k, v, icon, attention, hint }: { k: string; v: ReactNode; icon?: IconName; attention?: boolean; hint?: string }) {
  return (
    <div className={`glass stat${attention ? " attention" : ""}`} title={hint}>
      <div className="k">{icon && <Icon name={icon} size={14} />}{k}</div>
      <div className="v">{v}</div>
    </div>
  );
}
export function Empty({ title, children, icon = "spark" }: { title: string; children?: ReactNode; icon?: IconName }) {
  return (
    <div className="empty">
      <div className="art"><Icon name={icon} /></div>
      <strong>{title}</strong>
      {children && <div className="muted" style={{ maxWidth: "52ch" }}>{children}</div>}
    </div>
  );
}
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav className="row" aria-label="Pagination" style={{ justifyContent: "flex-end", marginTop: 10 }}>
      <button className="btn sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">Prev</button>
      <span className="faint num">{page} / {pages}</span>
      <button className="btn sm" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">Next</button>
    </nav>
  );
}
export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="stack" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ width: `${90 - i * 12}%` }} />)}
    </div>
  );
}
export function ErrorNote({ error }: { error: ApiError | null }) {
  if (!error) return null;
  return <div className="glass card" role="alert" style={{ borderColor: "var(--bad)" }}><strong>Could not load.</strong> <span className="muted">{error.message}</span></div>;
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="card-h"><h2>{title}</h2><button className="iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></button></div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- icons (hand-drawn 24px strokes)
const P: Record<string, string> = {
  home: "M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5",
  flow: "M5 6h6v4H5zM13 14h6v4h-6zM8 10v4h5M16 10V6h-5",
  megaphone: "M4 10v4h3l7 4V6L7 10H4zM17 9a4 4 0 0 1 0 6",
  search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-4-4",
  film: "M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  check: "M5 12.5l4.5 4.5L19 7",
  inbox: "M4 13l2.5-8h11L20 13v6H4zM4 13h5l1 2h4l1-2h5",
  chart: "M5 19V9M10 19V5M15 19v-7M20 19v-4",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18.5 14.8c1.7.8 2.7 2.5 3 5.2",
  plug: "M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0V8zM12 17v4",
  play: "M7 5l12 7-12 7z",
  spark: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6",
  queue: "M4 6h16M4 12h16M4 18h10",
  x: "M6 6l12 12M18 6 6 18",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z",
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM6 11a6 6 0 0 0 12 0M12 17v4",
  send: "M4 12l16-8-6 16-2-6-8-2z",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4",
  pause: "M8 5v14M16 5v14",
  alert: "M12 4 2.5 20h19zM12 10v4M12 17v.5",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  research: "M10 17a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 21l-5-5M7 10h6M10 7v6",
  pen: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  clapper: "M4 9h16v11H4zM4 9l2-5 14 0-2 5M9 4l-2 5M14 4l-2 5",
  rocket: "M12 15l-3-3c1-4 4-8 10-9-1 6-5 9-9 10zM9 12l-4 1-1 4 4-1M12 15l-1 4 4-1 1-4",
  chat: "M4 5h16v11H9l-5 4z",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  phone: "M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2",
  coins: "M12 9c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
};
export type IconName = keyof typeof P;
export function Icon({ name, size = 20, label }: { name: IconName; size?: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={P[name]} />
    </svg>
  );
}
export const AGENT_ICON: Record<string, IconName> = { research: "research", content: "pen", production: "clapper", distribution: "rocket", engagement: "chat", analytics: "chart", monetization: "coins" };

export function Sparkline({ values, color = "var(--accent)", height = 36 }: { values: number[]; color?: string; height?: number }) {
  if (values.length < 2) return null;
  const max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${height - 4 - ((v - min) / (max - min || 1)) * (height - 8)}`);
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" width="100%" height={height} aria-hidden="true">
      <polyline points={`0,${height} ${pts.join(" ")} 100,${height}`} fill={color} opacity="0.12" stroke="none" />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      <circle cx="100" cy={pts[pts.length - 1].split(",")[1]} r="2.4" fill={color} />
    </svg>
  );
}

export const PLATFORMS: { id: string; label: string; color: string }[] = [
  { id: "instagram", label: "Instagram", color: "#FF8FB1" },
  { id: "youtube", label: "YouTube", color: "#FF6B6B" },
  { id: "tiktok", label: "TikTok", color: "#5FE3E0" },
  { id: "x", label: "X (Twitter)", color: "#C9CDD8" },
  { id: "linkedin", label: "LinkedIn", color: "#6FA8FF" },
  { id: "pinterest", label: "Pinterest", color: "#FF5A5F" },
];
export const platformLabel = (id: string) => PLATFORMS.find((p) => p.id === id)?.label ?? id;
export function PlatformOptions() {
  return <>{PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</>;
}
