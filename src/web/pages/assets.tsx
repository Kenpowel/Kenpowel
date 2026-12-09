import { useState } from "react";
import type { CampaignList, KitData } from "../types.js";
import { DemoTag, Empty, ErrorNote, Icon, Loading, ModeTag, Status, platformLabel, useApi } from "../ui.js";

function CopyBtn({ text, label = "Copy" }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return <button className="btn sm" onClick={() => navigator.clipboard?.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 1500); }).catch(() => {})}>{ok ? "Copied" : label}</button>;
}

export function AssetsPage({ campaignId }: { campaignId?: string }) {
  const list = useApi<CampaignList>("/api/campaigns", { pageSize: "50" }, 0);
  const options = list.data?.items.filter((c) => !["draft", "researching", "writing"].includes(c.state)) ?? [];
  const id = campaignId ?? options[0]?.id;
  const { data, error, loading } = useApi<KitData>(id ? `/api/campaigns/${id}/kit` : null, undefined, 3000);
  const video = data?.media.find((m) => m.kind === "video"), thumb = data?.media.find((m) => m.kind === "thumbnail");
  const srtEn = data?.media.find((m) => m.kind === "subtitles_en"), srtAr = data?.media.find((m) => m.kind === "subtitles_ar");
  const sc = data?.spokecast;
  return (
    <>
      <section className="hero">
        <div><div className="eyebrow">Publishing kit</div><h1>Ready to post, platform by platform</h1><p>The exact caption, title, hashtags and media each platform receives, already sized and checked, plus the Spokecast voiceover script. Copy and post by hand, or let Distribution publish.</p></div>
        <select className="input" style={{ width: "auto" }} aria-label="Campaign" value={id ?? ""} onChange={(e) => (location.hash = `assets/${e.target.value}`)}>
          {options.length === 0 && <option value="">No campaigns with content yet</option>}
          {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </section>
      <ErrorNote error={error} />
      {!id ? <div className="glass card"><Empty title="No kit yet" icon="film">Run the demo or a campaign through Production to get a publishing kit.</Empty></div> : loading && !data ? <div className="glass card"><Loading rows={6} /></div> : data && !data.content ? (
        <div className="glass card"><Empty title="Content not ready" icon="pen">The Content Engine is still writing this campaign.</Empty></div>
      ) : data && (
        <>
          <div className="split">
            <section className="glass card stack">
              <div className="card-h"><h2>Master video</h2><DemoTag show={data.campaign.demo} /></div>
              <div className="row" style={{ alignItems: "flex-start", gap: 18 }}>
                <div className="phone" style={{ maxWidth: 200 }}>{video ? <video src={video.url} poster={thumb?.url} controls muted playsInline aria-label="Master video" /> : thumb ? <img src={thumb.url} alt="Thumbnail" /> : null}</div>
                <div className="stack" style={{ flex: 1, minWidth: 200 }}>
                  <dl className="kv"><dt>Format</dt><dd>{video ? `${video.width}×${video.height} · ${video.durationSec}s · H.264/AAC` : "Preview render (server renders MP4)"}</dd><dt>Version</dt><dd>v{data.content!.version}</dd><dt>Rights</dt><dd>{data.media[0]?.rights.notes}</dd></dl>
                  <div className="row">
                    {video && <a className="btn sm" href={video.url} download target="_blank" rel="noreferrer"><Icon name="film" size={14} />Video</a>}
                    {thumb && <a className="btn sm" href={thumb.url} download target="_blank" rel="noreferrer">Thumbnail</a>}
                    {srtEn && <a className="btn sm" href={srtEn.url} download target="_blank" rel="noreferrer">Captions EN</a>}
                    {srtAr && <a className="btn sm" href={srtAr.url} download target="_blank" rel="noreferrer">Captions AR</a>}
                  </div>
                </div>
              </div>
            </section>
            {sc && (
              <section className="glass card stack">
                <div className="card-h"><h2>Spokecast script</h2><span className="faint num">{sc.totalSec}s · {sc.voice}</span></div>
                <div className="timeline">{sc.lines.map((l) => <div key={l.n} className="tl"><span className="dot" /><span><b>{l.onScreen}</b><div className="muted" style={{ fontSize: 13 }}>🎙 {l.voiceover}</div></span><span className="faint num">{l.start}–{l.end}s</span></div>)}</div>
                <CopyBtn text={sc.lines.map((l) => `[${l.start}-${l.end}s] ${l.voiceover}`).join("\n")} label="Copy voiceover script" />
              </section>
            )}
          </div>
          <section className="kit">
            {data.items.map((it) => (
              <article key={it.platform + (it.account?.id ?? "")} className="glass card stack">
                <div className="row"><strong style={{ fontSize: 16 }}>{platformLabel(it.platform)}</strong>{it.account && <span className="faint">@{it.account.handle}</span>}{it.account && <ModeTag mode={it.account.mode} />}<span className="spacer" />{it.publication ? <Status s={it.publication.status} /> : <Status s="draft" label="ready" />}</div>
                {it.title && <div><div className="eyebrow">Title</div><div>{it.title}</div></div>}
                <div><div className="eyebrow">Caption as published</div><pre className="code" dir="auto" style={{ maxHeight: 200 }}>{it.text}</pre></div>
                <div className="row"><span className={`pill ${it.issues.length ? "bad" : "good"}`}>{it.length}/{it.maxLength} characters</span><span className="faint" style={{ fontSize: 12 }}>{it.hashtags.join(" ")}</span></div>
                {it.publication?.url && <a className="link" href={it.publication.url} target="_blank" rel="noreferrer">View post</a>}
                <div className="row"><CopyBtn text={it.text} label="Copy caption" />{it.title && <CopyBtn text={it.title} label="Copy title" />}<CopyBtn text={it.link} label="Copy link" /></div>
              </article>
            ))}
          </section>
        </>
      )}
    </>
  );
}
