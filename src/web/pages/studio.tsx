import { useEffect, useState } from "react";
import { api } from "../api.js";
import type { ApprovalsData, CampaignDetail, CampaignList, ContentVersion } from "../types.js";
import { DemoTag, Empty, ErrorNote, Icon, Loading, ModeTag, Pager, Status, ago, useAction, useApi } from "../ui.js";

export function StudioPage({ campaignId }: { campaignId?: string }) {
  const list = useApi<CampaignList>("/api/campaigns", { pageSize: "50" }, 0);
  const withContent = list.data?.items.filter((c) => !["draft", "researching"].includes(c.state)) ?? [];
  const id = campaignId ?? withContent[0]?.id;
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Studio</div><h1>Edit, rerender, keep every version</h1><p>Edits create a new version and invalidate the old approval. Copy changes reuse the render; hook or script changes rerender.</p></div>
        <select className="input" style={{ width: "auto" }} aria-label="Campaign" value={id ?? ""} onChange={(e) => (location.hash = `studio/${e.target.value}`)}>
          {withContent.length === 0 && <option value="">No campaigns with content</option>}
          {withContent.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </section>
      {id ? <Editor id={id} /> : <div className="glass card"><Empty title="Nothing to edit yet" icon="film">Run a campaign through the Content Engine first, or start the demo.</Empty></div>}
    </>
  );
}

function Editor({ id }: { id: string }) {
  const { data, error, loading } = useApi<CampaignDetail>(`/api/campaigns/${id}`, undefined, 2500);
  const [draft, setDraft] = useState<ContentVersion | null>(null);
  const [rtl, setRtl] = useState(false);
  const { run, busy } = useAction();
  const cv = data?.latestContent ?? null;
  useEffect(() => {
    if (cv && (!draft || draft.campaignId !== cv.campaignId || draft.version < cv.version)) setDraft(JSON.parse(JSON.stringify(cv)));
  }, [cv?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <ErrorNote error={error} />;
  if (loading || !data) return <div className="glass card"><Loading rows={6} /></div>;
  if (!cv || !draft) return <div className="glass card"><Empty title="No content yet" icon="pen">The Content Engine hasn't produced a package for this campaign.</Empty></div>;
  const media = data.currentMedia;
  const thumb = media.find((m) => m.kind === "thumbnail"), video = media.find((m) => m.kind === "video");
  const dirty = JSON.stringify(draft) !== JSON.stringify(cv);
  const save = () =>
    run(
      () => api.patch(`/api/content/${cv.id}`, {
        selectedHookId: draft.selectedHookId !== cv.selectedHookId ? draft.selectedHookId : undefined,
        hooks: draft.hooks.map((h) => ({ id: h.id, text: h.text })),
        script: JSON.stringify(draft.script) !== JSON.stringify(cv.script) ? draft.script : undefined,
        captions: draft.channelCopy.map((c) => ({ accountId: c.accountId, en: c.caption.en, ar: c.caption.ar })),
      }),
      "Saved as a new version. Approval is required again.",
    );
  const failing = cv.checks.filter((c) => c.status === "fail" && !c.resolved);
  const copy = draft.channelCopy[0];
  return (
    <div className="split">
      <section className="glass card stack">
        <div className="card-h"><h2>v{cv.version} {cv.editedBy && <span className="faint" style={{ fontWeight: 400 }}>· edited by {cv.editedBy}</span>}</h2>
          <div className="row"><DemoTag show={data.campaign.demo} /><button className="btn primary" disabled={!dirty || busy} onClick={save}>Save new version</button></div>
        </div>
        {failing.length > 0 && (
          <div className="glass card" style={{ borderColor: "var(--bad)", boxShadow: "none" }}>
            <strong>Failing checks block approval</strong>
            {failing.map((k) => <div key={k.id} className="row" style={{ marginTop: 6 }}><span className="muted" style={{ flex: 1 }}>{k.message}</span><button className="btn sm" onClick={() => run(() => api.patch(`/api/content/${cv.id}`, { resolveCheckIds: [k.id] }), "Marked resolved in a new version")}>Mark reviewed</button></div>)}
          </div>
        )}
        <h3>Hook</h3>
        <div className="hooks" role="radiogroup" aria-label="Hook options">
          {draft.hooks.map((h) => (
            <label key={h.id} className="hook" data-selected={h.id === draft.selectedHookId}>
              <input type="radio" name="hook" checked={h.id === draft.selectedHookId} onChange={() => setDraft({ ...draft, selectedHookId: h.id })} />
              <input className="input" aria-label="Hook text" value={h.text} onChange={(e) => setDraft({ ...draft, hooks: draft.hooks.map((x) => (x.id === h.id ? { ...x, text: e.target.value } : x)) })} />
              <span className="faint num">{h.score.toFixed(2)}</span>
            </label>
          ))}
        </div>
        <h3>Script</h3>
        {draft.script.map((s, i) => (
          <div key={s.id} className="grid" style={{ gridTemplateColumns: "60px 1fr 1fr", alignItems: "start" }}>
            <input className="input num" type="number" min={1} max={15} aria-label={`Scene ${i + 1} seconds`} value={s.durationSec} onChange={(e) => setDraft({ ...draft, script: draft.script.map((x) => (x.id === s.id ? { ...x, durationSec: Number(e.target.value) } : x)) })} />
            <input className="input" aria-label={`Scene ${i + 1} on-screen text`} value={s.onScreen} onChange={(e) => setDraft({ ...draft, script: draft.script.map((x) => (x.id === s.id ? { ...x, onScreen: e.target.value } : x)) })} />
            <input className="input" aria-label={`Scene ${i + 1} voiceover`} value={s.voiceover} onChange={(e) => setDraft({ ...draft, script: draft.script.map((x) => (x.id === s.id ? { ...x, voiceover: e.target.value } : x)) })} />
          </div>
        ))}
        <h3>Captions</h3>
        {draft.channelCopy.map((c) => (
          <div key={c.accountId} className="grid g2">
            <div className="field"><label htmlFor={`en-${c.accountId}`}>{c.platform} · English</label><textarea id={`en-${c.accountId}`} className="input" value={c.caption.en} onChange={(e) => setDraft({ ...draft, channelCopy: draft.channelCopy.map((x) => (x.accountId === c.accountId ? { ...x, caption: { ...x.caption, en: e.target.value } } : x)) })} /></div>
            <div className="field"><label htmlFor={`ar-${c.accountId}`}>{c.platform} · العربية</label><textarea id={`ar-${c.accountId}`} className="input ar" dir="rtl" lang="ar" value={c.caption.ar ?? ""} onChange={(e) => setDraft({ ...draft, channelCopy: draft.channelCopy.map((x) => (x.accountId === c.accountId ? { ...x, caption: { ...x.caption, ar: e.target.value } } : x)) })} /></div>
          </div>
        ))}
        <div className="row"><span className="faint">History:</span>{data.contents.map((v) => <span key={v.id} className="pill plain">v{v.version}{v.editedBy ? " ✎" : ""}</span>)}</div>
      </section>
      <aside className="glass card stack" style={{ alignItems: "center" }}>
        <div className="row" style={{ alignSelf: "stretch" }}><h2>Preview</h2><span className="spacer" /><button className="btn sm" aria-pressed={rtl} onClick={() => setRtl(!rtl)}>{rtl ? "English" : "Arabic RTL"}</button></div>
        <div className="phone">
          {video ? <video src={video.url} poster={thumb?.url} controls playsInline muted aria-label="Rendered video" /> : thumb ? <img src={thumb.url} alt="Thumbnail" /> : <div className="empty">Rendering…</div>}
        </div>
        {copy && (
          <div className="glass card" style={{ alignSelf: "stretch", boxShadow: "none" }} dir={rtl ? "rtl" : "ltr"}>
            <div className="faint" style={{ fontSize: 12 }}>{copy.platform} caption preview</div>
            <p className={rtl ? "ar" : ""} lang={rtl ? "ar" : "en"} style={{ marginBottom: 4 }}>{rtl ? copy.caption.ar ?? "No Arabic caption" : copy.caption.en}</p>
            <div className="faint" style={{ fontSize: 12 }} dir="ltr">{copy.hashtags.join(" ")}</div>
          </div>
        )}
      </aside>
    </div>
  );
}

export function ApprovalsPage() {
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useState(1);
  const { data, error, loading } = useApi<ApprovalsData>("/api/approvals", { status: status || undefined, page: String(page) }, 2000);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const { run, busy } = useAction();
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Approval Inbox</div><h1>Approve the exact version, media and accounts</h1><p>An approval covers one content version, one media package and a fixed list of accounts. Any change invalidates it.</p></div>
        <select className="input" style={{ width: "auto" }} aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="invalidated">Invalidated</option><option value="">All</option>
        </select>
      </section>
      <ErrorNote error={error} />
      {loading && !data ? <div className="glass card"><Loading /></div> : data && data.items.length === 0 ? (
        <div className="glass card"><Empty title={status === "pending" ? "Nothing waiting for review" : "No approvals here"} icon="check">New packages appear here after Production. Automated mode approves only when every check passes.</Empty></div>
      ) : (
        <div className="stack">
          {data?.items.map(({ approval: a, campaign, content, media, accounts }) => {
            const thumb = media.find((m) => m.kind === "thumbnail"), video = media.find((m) => m.kind === "video");
            const failing = content?.checks.filter((c) => c.status === "fail" && !c.resolved) ?? [];
            return (
              <article key={a.id} className="glass card">
                <div className="row" style={{ alignItems: "flex-start", gap: 18 }}>
                  <div className="phone" style={{ maxWidth: 170 }}>{video ? <video src={video.url} poster={thumb?.url} controls muted playsInline aria-label="Video" /> : thumb && <img src={thumb.url} alt="Thumbnail" />}</div>
                  <div className="stack" style={{ flex: 1, minWidth: 240 }}>
                    <div className="row"><Status s={a.status} /><strong>{campaign?.name}</strong><DemoTag show={!!campaign?.demo} /><span className="faint">v{content?.version} · requested {ago(a.createdAt)}</span></div>
                    <div className="row">{accounts.map((acc) => <span key={acc.id} className="pill plain">{acc.platform} @{acc.handle} <ModeTag mode={acc.mode} /></span>)}</div>
                    <p style={{ margin: 0 }}><b>{content?.hooks.find((h) => h.id === content.selectedHookId)?.text}</b></p>
                    <p className="muted" style={{ margin: 0 }}>{content?.channelCopy[0]?.caption.en}</p>
                    {content?.channelCopy[0]?.caption.ar && <p className="ar muted" lang="ar" dir="rtl" style={{ margin: 0 }}>{content.channelCopy[0].caption.ar}</p>}
                    <div className="row">{content?.checks.map((k) => <Status key={k.id} s={k.resolved && k.status === "fail" ? "pass" : k.status} label={k.kind.replace("_", " ")} />)}</div>
                    <div className="faint mono" style={{ fontSize: 11 }}>fingerprint {a.fingerprint.slice(0, 16)}… {a.decidedBy && `· ${a.decidedBy}`} {a.note && `· ${a.note}`}</div>
                    {a.status === "pending" && (
                      <div className="row">
                        <input className="input" style={{ flex: 1, minWidth: 180 }} aria-label="Note" placeholder="Note for the team (optional)" value={notes[a.id] ?? ""} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
                        <button className="btn danger" disabled={busy} onClick={() => run(() => api.post(`/api/approvals/${a.id}/decision`, { decision: "rejected", note: notes[a.id] ?? "" }), "Rejected")}>Reject</button>
                        <button className="btn primary" disabled={busy || failing.length > 0} title={failing.length ? "Resolve failing checks in Studio first" : undefined} onClick={() => run(() => api.post(`/api/approvals/${a.id}/decision`, { decision: "approved", note: notes[a.id] ?? "" }), "Approved and scheduled")}><Icon name="check" size={16} />Approve & schedule</button>
                      </div>
                    )}
                    {campaign && <a className="link" href={`#studio/${campaign.id}`}>Open in Studio</a>}
                  </div>
                </div>
              </article>
            );
          })}
          {data && <Pager page={data.page} pages={data.pages} onPage={setPage} />}
        </div>
      )}
    </>
  );
}
