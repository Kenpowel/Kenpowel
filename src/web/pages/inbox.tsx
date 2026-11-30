import { useState } from "react";
import { api } from "../api.js";
import type { CrmData, InboxData, IntegrationsData } from "../types.js";
import { DemoTag, Empty, ErrorNote, Icon, Loading, Modal, Pager, Status, ago, fmtMoney, fmtTime, useAction, useApi } from "../ui.js";

export function InboxPage() {
  const [f, setF] = useState<Record<string, string | undefined>>({ page: "1" });
  const { data, error, loading } = useApi<InboxData>("/api/inbox", f, 2000);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [sim, setSim] = useState(false);
  const { run, busy } = useAction();
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v || undefined, page: "1" }));
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Social Inbox</div><h1>Every comment and DM, sorted by intent</h1><p>Replies go out only after approval unless the brand allows the topic in automated mode. Complaints, sensitive topics and unclear intent go to a person.</p></div>
        <button className="btn" onClick={() => setSim(true)}><Icon name="send" size={16} />Simulate inbound (demo)</button>
      </section>
      <section className="glass card">
        <div className="filters">
          <select className="input" aria-label="Status" value={f.status ?? ""} onChange={(e) => set("status", e.target.value)}>
            <option value="">All conversations</option><option value="awaiting_reply_approval">Reply awaiting approval</option><option value="escalated">Escalated to a person</option><option value="replied">Replied</option><option value="suppressed">Opted out</option><option value="closed">Closed</option>
          </select>
          <select className="input" aria-label="Platform" value={f.platform ?? ""} onChange={(e) => set("platform", e.target.value)}>
            <option value="">All platforms</option><option value="instagram">Instagram</option><option value="youtube">YouTube</option>
          </select>
        </div>
      </section>
      <ErrorNote error={error} />
      {loading && !data ? <div className="glass card"><Loading /></div> : data && data.items.length === 0 ? (
        <div className="glass card"><Empty title="Inbox is clear" icon="inbox">Comments and DMs arrive through signed webhooks. Try “Simulate inbound” on a demo account.</Empty></div>
      ) : (
        <div className="grid g2">
          {data?.items.map(({ conversation: c, messages, campaign, lead }) => (
            <article key={c.id} className="glass card stack">
              <div className="row">
                <strong>@{c.participantHandle}</strong><span className="pill plain">{c.platform} {c.kind}</span><DemoTag show={c.demo} /><span className="spacer" /><Status s={c.status} />
              </div>
              <div className="row" style={{ fontSize: 12 }}>
                {c.intent && <span className="pill accent">{c.intent.replace(/_/g, " ")} · {Math.round((c.intentConfidence ?? 0) * 100)}%</span>}
                {campaign && <a className="link" href={`#workflow/${campaign.id}/engagement`}>{campaign.name}</a>}
                {lead && <a className="link" href="#crm">Lead · score {lead.score}</a>}
                {c.status === "escalated" && <span className="faint">Assigned to a community manager</span>}
              </div>
              <div className="stack" style={{ gap: 6 }}>
                {messages.map((m) => (
                  <div key={m.id} className={`bubble ${m.direction === "inbound" ? "in" : "out"}${m.status === "draft" ? " draft" : ""}`} dir="auto">
                    {m.status === "draft" ? (
                      <textarea className="input" aria-label="Edit reply" value={edits[m.id] ?? m.text} onChange={(e) => setEdits({ ...edits, [m.id]: e.target.value })} dir="auto" />
                    ) : m.text}
                    <div className="faint" style={{ fontSize: 11, marginTop: 4 }} dir="ltr">
                      {m.direction === "outbound" ? `${m.channel.replace("_", " ")} · ${m.status}${m.approvedBy ? ` · approved by ${m.approvedBy}` : ""}` : "received"} · {ago(m.createdAt)}
                    </div>
                    {m.status === "draft" && (
                      <div className="row" style={{ marginTop: 6, justifyContent: "flex-end" }}>
                        <button className="btn sm ghost" disabled={busy} onClick={() => run(() => api.post(`/api/messages/${m.id}/decision`, { decision: "reject" }), "Reply discarded")}>Discard</button>
                        <button className="btn sm primary" disabled={busy} onClick={() => run(() => api.post(`/api/messages/${m.id}/decision`, { decision: "approve", text: edits[m.id] }), "Approved; sending")}>Approve & send</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
      {data && <Pager page={data.page} pages={data.pages} onPage={(p) => setF((x) => ({ ...x, page: String(p) }))} />}
      {sim && <Simulate onClose={() => setSim(false)} />}
    </>
  );
}

function Simulate({ onClose }: { onClose: () => void }) {
  const integ = useApi<IntegrationsData>("/api/integrations", undefined, 0);
  const fixtures = (integ.data?.accounts ?? []).filter((a) => a.account.mode === "fixture" && a.account.workspaceId);
  const [form, setForm] = useState({ accountId: "", handle: "new.prospect", text: "DEMO please, we ship 120 parcels a day", kind: "comment", deliveryId: "" });
  const { run, busy } = useAction();
  const accountId = form.accountId || fixtures[0]?.account.id || "";
  return (
    <Modal title="Simulate an inbound comment or DM" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(() => api.post<{ status: string; messages: number }>("/api/inbox/simulate", { ...form, accountId, deliveryId: form.deliveryId || undefined }), (r) => (r.status === "duplicate" ? "Duplicate delivery ignored" : `Accepted (${r.messages} message)`)).then((r) => r && onClose()); }}>
        <p className="muted" style={{ margin: 0 }}>Sends a signed webhook to a fixture account through the same path real providers use. Reuse a delivery ID to see duplicate handling.</p>
        <div className="grid g2">
          <div className="field"><label htmlFor="s-acct">Account</label><select id="s-acct" className="input" value={accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>{fixtures.map(({ account: a }) => <option key={a.id} value={a.id}>{a.platform} @{a.handle}</option>)}</select></div>
          <div className="field"><label htmlFor="s-kind">Type</label><select id="s-kind" className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="comment">Comment</option><option value="dm">Direct message</option></select></div>
          <div className="field"><label htmlFor="s-handle">From handle</label><input id="s-handle" className="input" value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} /></div>
          <div className="field"><label htmlFor="s-dlv">Delivery ID (optional)</label><input id="s-dlv" className="input" value={form.deliveryId} onChange={(e) => setForm({ ...form, deliveryId: e.target.value })} placeholder="auto" /></div>
        </div>
        <div className="field"><label htmlFor="s-text">Text</label><textarea id="s-text" className="input" dir="auto" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} /></div>
        <div className="row">{["DEMO please, we ship 120 parcels a day", "How much for 50 shipments a week?", "كم السعر لـ ١٠٠ شحنة؟", "Worst service, my parcel never arrived", "STOP"].map((t) => <button type="button" key={t} className="btn sm" onClick={() => setForm({ ...form, text: t })} dir="auto">{t}</button>)}</div>
        <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !accountId}>Send webhook</button></div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ CRM
export function CrmPage() {
  const [f, setF] = useState<Record<string, string | undefined>>({ page: "1" });
  const { data, error, loading } = useApi<CrmData>("/api/crm", f, 2500);
  const [open, setOpen] = useState<string | null>(null);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v || undefined, page: "1" }));
  const item = data?.items.find((i) => i.lead.id === open) ?? null;
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">CRM</div><h1>Leads from social, with the post that earned them</h1><p>One lead per person, deduplicated by provider ID and verified email. Engagement, qualified leads, meetings, pipeline and collected revenue are kept apart.</p></div>
      </section>
      <section className="glass card">
        <div className="filters">
          <input className="input" aria-label="Search leads" placeholder="Search handle or email" value={f.q ?? ""} onChange={(e) => set("q", e.target.value)} />
          <select className="input" aria-label="Stage" value={f.stage ?? ""} onChange={(e) => set("stage", e.target.value)}>
            <option value="">All stages</option>{["new", "qualified", "meeting_booked", "won", "lost", "unqualified"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
          </select>
        </div>
        <div className="divider" />
        <ErrorNote error={error} />
        {loading && !data ? <Loading /> : data && data.items.length === 0 ? <Empty title="No leads yet" icon="users">Qualifying comments like “DEMO” or price questions create leads automatically.</Empty> : data && (
          <div className="tablewrap"><table>
            <thead><tr><th>Lead</th><th>Stage</th><th>Score</th><th>Source</th><th>Touches</th><th>Consent</th><th>Meeting</th><th>Opportunity</th></tr></thead>
            <tbody>{data.items.map(({ lead: l, meetings, opportunities, campaign, suppressed }) => (
              <tr key={l.id} className="clickable" onClick={() => setOpen(l.id)}>
                <td><button className="link" onClick={() => setOpen(l.id)}>@{l.handle}</button> <DemoTag show={l.demo} /><div className="faint" style={{ fontSize: 12 }}>{l.platform}{l.email ? ` · ${l.email}${l.emailVerified ? " ✓" : ""}` : ""}</div></td>
                <td><Status s={suppressed ? "suppressed" : l.stage} /></td>
                <td className="num">{l.score}</td>
                <td className="muted">{campaign?.name ?? "—"}</td>
                <td className="num">{l.touches}</td>
                <td>{l.consent?.marketing ? <span className="check">recorded</span> : <span className="faint">none</span>}</td>
                <td className="faint">{fmtTime(meetings.find((m) => m.status === "confirmed")?.slotStart)}</td>
                <td className="num">{opportunities[0] ? fmtMoney(opportunities[0].valueMinor, opportunities[0].currency) : "—"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {data && <Pager page={data.page} pages={data.pages} onPage={(p) => setF((x) => ({ ...x, page: String(p) }))} />}
      </section>
      {data && data.suppressions.length > 0 && (
        <section className="glass card">
          <div className="card-h"><h2>Suppression list</h2><span className="faint">never contacted again</span></div>
          {data.suppressions.map((s) => <div key={s.id} className="row" style={{ fontSize: 13 }}><Status s="suppressed" label={s.reason.replace("_", " ")} /><span className="mono">{s.identityKey}</span><span className="faint">{s.source} · {ago(s.createdAt)}</span></div>)}
        </section>
      )}
      {item && <LeadModal item={item} onClose={() => setOpen(null)} />}
    </>
  );
}

function LeadModal({ item, onClose }: { item: CrmData["items"][number]; onClose: () => void }) {
  const { lead: l, opportunities, meetings, touches, suppressed } = item;
  const slots = useApi<{ slots: string[] }>("/api/slots", undefined, 0);
  const [email, setEmail] = useState(l.email ?? "");
  const [custom, setCustom] = useState("");
  const { run, busy } = useAction();
  const confirmed = meetings.find((m) => m.status === "confirmed");
  return (
    <Modal title={`@${l.handle}`} onClose={onClose}>
      <div className="stack">
        <div className="row"><Status s={suppressed ? "suppressed" : l.stage} /><span className="pill plain num">score {l.score}</span><span className="faint mono" style={{ fontSize: 12 }}>{l.identityKey}</span></div>
        <div className="grid g2">
          <div className="field"><label htmlFor="l-email">Email</label><input id="l-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" /></div>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <button className="btn sm" disabled={busy || !email} onClick={() => run(() => api.patch(`/api/leads/${l.id}`, { email, emailVerified: true }), "Saved; duplicate leads with this verified email are merged")}>Save as verified</button>
            <button className="btn sm" disabled={busy} onClick={() => run(() => api.patch(`/api/leads/${l.id}`, { consentMarketing: !l.consent?.marketing }), l.consent?.marketing ? "Consent removed" : "Consent recorded")}>{l.consent?.marketing ? "Remove consent" : "Record consent"}</button>
          </div>
        </div>
        <h3>Meeting</h3>
        {confirmed ? <div className="row"><Status s="confirmed" /><span>{fmtTime(confirmed.slotStart)}</span><span className="faint mono" style={{ fontSize: 12 }}>{confirmed.calendarEventId}</span></div> : (
          <div className="row">
            {slots.data?.slots.slice(0, 4).map((s) => <button key={s} className="btn sm" disabled={busy || suppressed} onClick={() => run(() => api.post(`/api/leads/${l.id}/book`, { slotStart: s }), "Meeting confirmed")}>{fmtTime(s)}</button>)}
            <input className="input" style={{ width: "auto" }} type="datetime-local" aria-label="Custom time" value={custom} onChange={(e) => setCustom(e.target.value)} />
            <button className="btn sm" disabled={!custom || busy} onClick={() => run(() => api.post(`/api/leads/${l.id}/book`, { slotStart: new Date(custom).toISOString() }), "Meeting confirmed")}>Book</button>
          </div>
        )}
        <h3>Opportunities</h3>
        {opportunities.length === 0 ? <span className="faint">None</span> : opportunities.map((o) => (
          <div key={o.id} className="row">
            <span className="num">{fmtMoney(o.valueMinor, o.currency)}</span><Status s={o.stage} /><Status s={o.paymentLinkStatus === "none" ? "idle" : o.paymentLinkStatus} label={o.paymentLinkStatus === "none" ? "no payment link" : o.paymentLinkStatus.replace(/_/g, " ")} />
            {o.paymentLinkUrl && <a className="link mono" style={{ fontSize: 12 }} href={o.paymentLinkUrl} target="_blank" rel="noreferrer">payment link</a>}
            <span className="spacer" />
            {o.paymentLinkStatus === "none" && <button className="btn sm" onClick={() => run(() => api.post(`/api/opportunities/${o.id}/payment-link`), "Requested")}>Request payment link</button>}
            {o.paymentLinkStatus === "pending_finance_approval" && <button className="btn sm primary" onClick={() => run(() => api.post(`/api/opportunities/${o.id}/payment-link/approve`), "Payment link created")}>Finance: approve</button>}
          </div>
        ))}
        <h3>Attribution</h3>
        <div className="timeline">{touches.map((t) => <div key={t.id} className="tl"><span className="dot" /><span>{t.kind} <span className="faint">· {t.rule.replace(/_/g, " ")}</span>{t.utm.utm_campaign && <span className="faint mono" style={{ fontSize: 11 }}> utm_campaign={t.utm.utm_campaign}</span>}</span><span className="faint">{ago(t.at)}</span></div>)}</div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn" disabled={busy} onClick={() => run(() => api.post(`/api/leads/${l.id}/follow-up`), "Follow-up drafted in Social Inbox")}>Draft follow-up</button>
        </div>
      </div>
    </Modal>
  );
}
