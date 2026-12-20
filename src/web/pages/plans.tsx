import { useEffect, useState } from "react";
import { api } from "../api.js";
import type { Plan } from "../types.js";
import { Empty, ErrorNote, Icon, Loading, MoneyList, Status, ago, fmtMoney, fmtTime, useAction, useApi } from "../ui.js";
import { LINKS } from "./settings.js";

interface BillingData {
  plans: Plan[];
  provider: string;
  mode: "fixture" | "test" | "live" | "error";
  subscriptions: { items: { id: string; planName: string; email: string | null; status: string; amountMinor: number; currency: string; mode: string; createdAt: string; source: string; currentPeriodEnd: string | null }[]; monthlyRecurring: { currency: string; minor: number }[] };
}

const MODE_LABEL: Record<string, { label: string; tone: string }> = {
  fixture: { label: "Simulated Stripe (demo)", tone: "info" },
  test: { label: "Stripe test mode", tone: "warn" },
  live: { label: "Stripe LIVE: real payments", tone: "good" },
  error: { label: "Stripe not reachable", tone: "bad" },
};

function PlanEditor({ plan, onSaved }: { plan: Plan; onSaved: () => void }) {
  const src = plan.draft ?? plan;
  const [f, setF] = useState({ name: src.name, tagline: src.tagline, price: String(src.priceMinor / 100), currency: src.currency, interval: src.interval, features: src.features.join("\n"), highlighted: src.highlighted, contactOnly: src.contactOnly, active: src.active, ctaLabel: src.ctaLabel });
  useEffect(() => {
    const s = plan.draft ?? plan;
    setF({ name: s.name, tagline: s.tagline, price: String(s.priceMinor / 100), currency: s.currency, interval: s.interval, features: s.features.join("\n"), highlighted: s.highlighted, contactOnly: s.contactOnly, active: s.active, ctaLabel: s.ctaLabel });
  }, [plan.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const { run, busy } = useAction();
  const id = (k: string) => `${plan.key}-${k}`;
  const save = () => run(() => api.patch(`/api/billing/plans/${plan.key}`, {
    name: f.name, tagline: f.tagline, priceMinor: Math.round(Number(f.price) * 100), currency: f.currency, interval: f.interval,
    features: f.features.split("\n").map((x) => x.trim()).filter(Boolean), highlighted: f.highlighted, contactOnly: f.contactOnly, active: f.active, ctaLabel: f.ctaLabel,
  }), "Draft saved. Press Save and publish to put it live.").then(onSaved);
  return (
    <article className={`glass card stack${f.highlighted ? " plan-hot" : ""}`}>
      <div className="row"><h2>{plan.name}</h2>{plan.draft && <Status s="pending" label="unpublished changes" />}{!plan.active && <Status s="paused" label="hidden" />}<span className="spacer" /><span className="faint mono" style={{ fontSize: 11 }}>{plan.key}</span></div>
      <div className="grid g2">
        <div className="field"><label htmlFor={id("name")}>Plan name</label><input id={id("name")} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label htmlFor={id("cta")}>Button text</label><input id={id("cta")} className="input" value={f.ctaLabel} onChange={(e) => setF({ ...f, ctaLabel: e.target.value })} /></div>
      </div>
      <div className="field"><label htmlFor={id("tag")}>One-line description</label><input id={id("tag")} className="input" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></div>
      <div className="grid g3">
        <div className="field"><label htmlFor={id("price")}>Price per {f.interval}</label><input id={id("price")} className="input num" type="number" min={0} step="1" disabled={f.contactOnly} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
        <div className="field"><label htmlFor={id("cur")}>Currency</label><select id={id("cur")} className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{["AED", "USD", "EUR", "GBP", "SAR"].map((c) => <option key={c}>{c}</option>)}</select></div>
        <div className="field"><label htmlFor={id("int")}>Billing</label><select id={id("int")} className="input" value={f.interval} onChange={(e) => setF({ ...f, interval: e.target.value as "month" | "year" })}><option value="month">Monthly</option><option value="year">Yearly</option></select></div>
      </div>
      <div className="field"><label htmlFor={id("feat")}>What's included (one per line)</label><textarea id={id("feat")} className="input" style={{ minHeight: 100 }} value={f.features} onChange={(e) => setF({ ...f, features: e.target.value })} /></div>
      <div className="row" style={{ fontSize: 13 }}>
        <label className="row"><input type="checkbox" checked={f.highlighted} onChange={(e) => setF({ ...f, highlighted: e.target.checked })} /> Highlight as most popular</label>
        <label className="row"><input type="checkbox" checked={f.contactOnly} onChange={(e) => setF({ ...f, contactOnly: e.target.checked })} /> Sold by talking to us (no online checkout)</label>
        <label className="row"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Show on website</label>
      </div>
      <div className="row"><button className="btn" disabled={busy} onClick={save}>Save draft</button><span className="spacer" />
        <span className="faint" style={{ fontSize: 12 }}>Live: {plan.contactOnly ? "contact sales" : fmtMoney(plan.priceMinor, plan.currency)} · published {plan.publishedAt ? ago(plan.publishedAt) : "never"}</span>
      </div>
      {!plan.contactOnly && (
        <dl className="kv" style={{ fontSize: 12 }}>
          <dt>Stripe product</dt><dd className="mono">{plan.stripe.productId ?? "not created yet"}</dd>
          <dt>Stripe price</dt><dd className="mono">{plan.stripe.priceId ?? "not created yet"}</dd>
          <dt>Payment link</dt><dd>{plan.stripe.paymentLinkUrl ? <a className="link" href={plan.stripe.paymentLinkUrl} target="_blank" rel="noreferrer">{plan.stripe.paymentLinkUrl.startsWith("#") ? "open simulated checkout" : plan.stripe.paymentLinkUrl}</a> : "created when you publish"}</dd>
          {plan.stripe.error && (<><dt>Last error</dt><dd style={{ color: "var(--bad)" }}>{plan.stripe.error}</dd></>)}
        </dl>
      )}
    </article>
  );
}

export function PlansPage() {
  const { data, error, loading, reload } = useApi<BillingData>("/api/billing", undefined, 5000);
  const { run, busy } = useAction();
  const [confirmReset, setConfirmReset] = useState(false);
  if (error) return <ErrorNote error={error} />;
  if (loading || !data) return <div className="glass card"><Loading rows={8} /></div>;
  const m = MODE_LABEL[data.mode] ?? MODE_LABEL.error;
  const pending = data.plans.filter((p) => p.draft).length;
  const thanks = `${LINKS.products}?checkout=success`;
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Plans & Pricing</div><h1>What customers pay, and who has paid</h1><p>Prices here appear on the website and in Stripe. Changes stay as drafts until you press Save and publish.</p></div>
        <div className="row">
          <span className={`pill ${m.tone}`}>{m.label}</span>
          {confirmReset ? (
            <><span className="faint">Reset every plan to the original prices?</span><button className="btn danger" onClick={() => run(() => api.post("/api/billing/reset"), "Defaults loaded as a draft. Publish to make them live.").then(() => { setConfirmReset(false); reload(); })}>Yes, reset</button><button className="btn ghost" onClick={() => setConfirmReset(false)}>Cancel</button></>
          ) : <button className="btn" onClick={() => setConfirmReset(true)}>Reset to defaults</button>}
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.post<{ results: { key: string; ok: boolean; error: string | null }[] }>("/api/billing/publish", { successUrl: thanks }), (r) => (r.results.every((x) => x.ok) ? "Published to Stripe and the website" : `Some plans failed: ${r.results.filter((x) => !x.ok).map((x) => `${x.key}: ${x.error}`).join("; ")}`)).then(reload)}>
            <Icon name="rocket" size={16} />Save and publish{pending ? ` (${pending})` : ""}
          </button>
        </div>
      </section>

      <section className="kpis">
        <div className="glass bigcard"><span className="faint">Monthly recurring revenue</span><span className="v" style={{ fontSize: 28 }}><MoneyList items={data.subscriptions.monthlyRecurring} empty="0" /></span><span className="faint" style={{ fontSize: 12 }}>active subscriptions</span></div>
        <div className="glass bigcard"><span className="faint">Paying customers</span><span className="v">{data.subscriptions.items.filter((s) => s.status === "active" || s.status === "trialing").length}</span></div>
        <div className="glass bigcard"><span className="faint">Checkouts started</span><span className="v">{data.subscriptions.items.length}</span></div>
        <div className="glass bigcard"><span className="faint">Payment provider</span><span className="v" style={{ fontSize: 22 }}>Stripe</span><span className="faint" style={{ fontSize: 12 }}>{data.provider}</span></div>
      </section>

      <section className="grid g3">{data.plans.map((p) => <PlanEditor key={p.id} plan={p} onSaved={reload} />)}</section>

      <section className="glass card">
        <div className="card-h"><h2>Customers who bought</h2><span className="faint">from website checkout and payment links</span></div>
        {data.subscriptions.items.length === 0 ? <Empty title="No purchases yet" icon="coins">When someone pays on the website, they appear here within seconds.</Empty> : (
          <div className="tablewrap"><table>
            <thead><tr><th>Customer</th><th>Plan</th><th>Status</th><th>Amount</th><th>Mode</th><th>Started</th><th>Renews</th></tr></thead>
            <tbody>{data.subscriptions.items.map((s) => <tr key={s.id}><td>{s.email ?? "—"}<div className="faint" style={{ fontSize: 11 }}>{s.source}</div></td><td>{s.planName}</td><td><Status s={s.status === "active" ? "approved" : s.status === "checkout_started" ? "pending" : s.status === "canceled" ? "cancelled" : "warn"} label={s.status.replace("_", " ")} /></td><td className="num">{fmtMoney(s.amountMinor, s.currency)}</td><td>{s.mode === "live" ? <span className="tag-live">Live</span> : <span className="tag-demo">{s.mode}</span>}</td><td className="faint">{fmtTime(s.createdAt)}</td><td className="faint">{fmtTime(s.currentPeriodEnd)}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      <section className="glass card stack">
        <h2>Connecting your Stripe account</h2>
        <ol className="muted" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
          <li>On the server, set <span className="mono">STRIPE_SECRET_KEY</span> (start with a <b>test</b> key, <span className="mono">sk_test_…</span>).</li>
          <li>In Stripe, add a webhook to <span className="mono">{location.origin.startsWith("http") ? location.origin : "https://your-pulse7-server"}/webhooks/stripe</span> for checkout.session.completed, customer.subscription.updated, customer.subscription.deleted and invoice.payment_failed. Put its signing secret in <span className="mono">STRIPE_WEBHOOK_SECRET</span>.</li>
          <li>Press <b>Save and publish</b>. Stripe gets the products, prices and payment links, and the website buttons start taking payments.</li>
          <li>Buy once with the test card 4242 4242 4242 4242. When it shows here as active, switch to your live key.</li>
        </ol>
      </section>
    </>
  );
}

export function CheckoutSimPage({ sessionId }: { sessionId: string }) {
  const [email, setEmail] = useState("customer@example.com");
  const [done, setDone] = useState<null | { planName: string; amountMinor: number; currency: string }>(null);
  const { run, busy } = useAction();
  return (
    <div style={{ display: "grid", placeItems: "center", padding: "24px 0" }}>
      <section className="glass card stack" style={{ width: "min(460px, 100%)" }}>
        <div className="row"><span className="tag-demo">Simulated Stripe checkout</span><span className="spacer" /><span className="faint" style={{ fontSize: 12 }}>No money moves</span></div>
        {done ? (
          <div className="stack" style={{ textAlign: "center", padding: 12 }}>
            <div style={{ fontSize: 46 }}>✅</div>
            <h2>Welcome to Pulse7 {done.planName}</h2>
            <p className="muted" style={{ margin: 0 }}>{fmtMoney(done.amountMinor, done.currency)} a month. A receipt and your login details go to {email}.</p>
            <a className="btn primary" href="#plans">See it in Plans & Pricing</a>
          </div>
        ) : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post(`/api/public/checkout/${sessionId}/simulate`, { email }); const st = sessionId.startsWith("plink_") ? null : await api.get<{ planName: string; amountMinor: number; currency: string }>(`/api/public/checkout/${sessionId}`); setDone(st ?? { planName: sessionId.replace("plink_", ""), amountMinor: 0, currency: "AED" }); return true; }, "Payment simulated"); }}>
            <h2>Subscribe to Pulse7</h2>
            <div className="field"><label htmlFor="sim-email">Email</label><input id="sim-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="field"><label htmlFor="sim-card">Card (test)</label><input id="sim-card" className="input mono" value="4242 4242 4242 4242   12/34   123" readOnly /></div>
            <button className="btn primary" disabled={busy}>Pay (simulated)</button>
          </form>
        )}
      </section>
    </div>
  );
}
