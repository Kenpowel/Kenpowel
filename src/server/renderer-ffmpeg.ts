// FFmpeg renderer: vertical 1080x1920 H.264/AAC short with burned-in scene
// captions over a brand gradient, plus a JPEG thumbnail and SRT sidecars.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { storyboardSvg } from "../core/providers/fixtures.js";
import type { ObjectStorage, RenderInput, RenderOutput, Renderer } from "../core/providers/ports.js";

const run = promisify(execFile);

const FONT_CANDIDATES = [
  "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf",
  "/usr/share/fonts/opentype/inter/Inter-Bold.otf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
  "/Library/Fonts/Arial Bold.ttf",
];

function wrap(text: string, max: number): string {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    if ((cur + " " + w).trim().length > max) {
      if (cur) out.push(cur);
      cur = w;
    } else cur = (cur + " " + w).trim();
  }
  if (cur) out.push(cur);
  return out.join("\n");
}

const hex = (c: string) => `0x${c.replace("#", "")}`;

export class FfmpegRenderer implements Renderer {
  readonly name = "ffmpeg";
  private font: string;
  constructor(private storage: ObjectStorage, private workDir: string, fontPath?: string) {
    this.font = fontPath && existsSync(fontPath) ? fontPath : FONT_CANDIDATES.find((f) => existsSync(f)) ?? "";
  }

  static async available(): Promise<boolean> {
    try {
      await run("ffmpeg", ["-hide_banner", "-version"]);
      return true;
    } catch {
      return false;
    }
  }

  async render(input: RenderInput): Promise<RenderOutput> {
    const dir = join(this.workDir, input.campaignId, `v${input.version}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const total = input.scenes.reduce((n, s) => n + s.durationSec, 0);
    const c = input.brand.colors;
    const filters: string[] = [];
    let t = 0;
    const fontArg = this.font ? `fontfile='${this.font}':` : "";
    // Brand mark (top) and a dark caption panel.
    const markFile = join(dir, "mark.txt");
    writeFileSync(markFile, input.brand.logoText.toUpperCase());
    filters.push(`drawbox=x=60:y=1040:w=960:h=720:color=${hex(c.ink)}@0.55:t=fill`);
    filters.push(`drawtext=${fontArg}textfile='${markFile}':fontsize=44:fontcolor=${hex(c.ink)}:x=80:y=140`);
    input.scenes.forEach((s, i) => {
      const f = join(dir, `scene${i}.txt`);
      writeFileSync(f, wrap(s.onScreen, 19).split("\n").slice(0, 5).join("\n"));
      const a = t.toFixed(2), b = (t + s.durationSec).toFixed(2);
      filters.push(`drawtext=${fontArg}text='${String(i + 1).padStart(2, "0")}':fontsize=420:fontcolor=white@0.22:x=70:y=330:enable='between(t,${a},${b})'`);
      filters.push(`drawtext=${fontArg}textfile='${f}':fontsize=${i === 0 ? 84 : 76}:line_spacing=16:fontcolor=white:x=100:y=1100:enable='between(t,${a},${b})'`);
      filters.push(`drawtext=${fontArg}text='${i + 1}/${input.scenes.length}':fontsize=36:fontcolor=white@0.8:x=100:y=1690:enable='between(t,${a},${b})'`);
      t += s.durationSec;
    });
    const video = join(dir, "short.mp4");
    const thumb = join(dir, "thumbnail.jpg");
    await run(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", `gradients=s=1080x1920:c0=${hex(c.primary)}:c1=${hex(c.secondary)}:x0=0:y0=0:x1=1080:y1=1920:d=${total}:r=30:speed=0.008`,
        "-f", "lavfi", "-i", `anullsrc=channel_layout=stereo:sample_rate=48000`,
        "-vf", filters.join(","), "-t", String(total),
        "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-profile:v", "high", "-movflags", "+faststart",
        "-c:a", "aac", "-b:a", "128k", "-shortest", video,
      ],
      { timeout: 120_000 },
    );
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", "1.5", "-i", video, "-frames:v", "1", "-q:v", "3", thumb], { timeout: 30_000 });
    const probe = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", video]);
    const meta = JSON.parse(probe.stdout) as { streams: { width: number; height: number }[]; format: { duration: string } };
    const key = `media/${input.campaignId}/v${input.version}`;
    const vid = await this.storage.put(`${key}/short.mp4`, readFileSync(video), "video/mp4");
    const th = await this.storage.put(`${key}/thumbnail.jpg`, readFileSync(thumb), "image/jpeg");
    const sb = await this.storage.put(`${key}/storyboard.svg`, storyboardSvg(input.brand, input.scenes), "image/svg+xml");
    const subtitles: RenderOutput["subtitles"] = [{ lang: "en", url: (await this.storage.put(`${key}/captions.en.srt`, input.srtEn, "application/x-subrip")).url }];
    if (input.srtAr) subtitles.push({ lang: "ar", url: (await this.storage.put(`${key}/captions.ar.srt`, input.srtAr, "application/x-subrip")).url });
    return {
      video: { url: vid.url, mime: "video/mp4", bytes: statSync(video).size, durationSec: Math.round(Number(meta.format.duration) * 10) / 10, width: meta.streams[0].width, height: meta.streams[0].height },
      thumbnail: { url: th.url, mime: "image/jpeg", bytes: th.bytes, width: 1080, height: 1920 },
      storyboard: { url: sb.url, mime: "image/svg+xml" },
      subtitles,
      renderer: `ffmpeg (${this.font ? this.font.split("/").pop() : "default font"})`,
    };
  }
}

/** Optional remote rendering service: POSTs the render input and expects a RenderOutput back. */
export class RemoteRenderer implements Renderer {
  readonly name = "remote-render-service";
  constructor(private url: string) {}
  async render(input: RenderInput): Promise<RenderOutput> {
    const res = await fetch(this.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    if (!res.ok) throw new Error(`Remote renderer returned ${res.status}`);
    return (await res.json()) as RenderOutput;
  }
}
