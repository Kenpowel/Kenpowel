// Renders the Pulse7 promo kit: Spokecast voiceover + animated video in four
// platform sizes, thumbnails, GIF previews, subtitles and per-platform captions.
// Usage: node marketing/render/render.mjs [--only vertical] [--fps 24]
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, "../kit");
const TMP = resolve(here, "../.tmp");
mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const FPS = args.includes("--fps") ? Number(args[args.indexOf("--fps") + 1]) : 24;
const VOICE = process.env.PULSE7_VOICE ?? "slt";

const SCRIPT = [
  { kind: "hook", lines: ["Your social media,", "run by 7 AI agents."], hi: "7 AI agents", vo: "Your social media, run by seven A.I. agents.", sub: "Your social media, run by seven AI agents." },
  { kind: "research", lines: ["It finds what your", "audience wants."], hi: "audience", vo: "Pulse seven researches what your audience actually wants.", sub: "Pulse7 researches what your audience actually wants." },
  { kind: "production", lines: ["Writes it. Renders", "the video."], hi: "Renders", vo: "Then it writes the script, and renders the video, in English and Arabic.", sub: "Then it writes the script and renders the video, in English and Arabic." },
  { kind: "distribute", lines: ["Posted to six", "platforms at once."], hi: "six", vo: "It posts to TikTok, Instagram, X, YouTube, LinkedIn, and Pinterest.", sub: "It posts to TikTok, Instagram, X, YouTube, LinkedIn and Pinterest." },
  { kind: "engage", lines: ["Every comment answered.", "Every lead booked."], hi: "booked.", vo: "Every comment gets an answer. And every lead gets booked.", sub: "Every comment gets an answer. Every lead gets booked." },
  { kind: "cta", lines: [], vo: "Pulse seven, by Intelsity. Comment demo, to see it work.", sub: "Pulse7 by Intelsity. Comment DEMO to see it work." },
];

const FORMATS = [
  { id: "vertical-9x16", W: 1080, H: 1920, for: ["TikTok", "Instagram Reels", "YouTube Shorts"] },
  { id: "square-1x1", W: 1080, H: 1080, for: ["LinkedIn", "X", "Instagram feed"] },
  { id: "pin-2x3", W: 1000, H: 1500, for: ["Pinterest"] },
  { id: "landscape-16x9", W: 1920, H: 1080, for: ["YouTube", "LinkedIn", "X"] },
];

const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { stdio: ["ignore", "ignore", "inherit"] });
const dur = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());

// 1. Spokecast voiceover lines, scene timing follows the voice.
let t = 0;
const scenes = SCRIPT.map((s, i) => {
  const txt = join(TMP, `vo${i}.txt`);
  writeFileSync(txt, s.vo);
  const wav = join(TMP, `vo${i}.wav`);
  ff(["-f", "lavfi", "-i", `flite=textfile='${txt}':voice=${VOICE}`, "-af", "atempo=1.06", "-ar", "48000", "-ac", "1", wav]);
  const d = dur(wav);
  const len = Math.max(3.2, Math.round((d + (s.kind === "cta" ? 1.6 : 0.7)) * 10) / 10);
  const sc = { ...s, start: Math.round(t * 100) / 100, end: Math.round((t + len) * 100) / 100, wav, voDur: d };
  t += len;
  return sc;
});
const TOTAL = Math.round(t * 100) / 100;
console.log(`script: ${scenes.length} scenes, ${TOTAL}s`);

// 2. Voice + soft pad bed.
const voice = join(OUT, "pulse7-spokecast-voiceover.wav");
ff([...scenes.flatMap((s) => ["-i", s.wav]), "-filter_complex", scenes.map((s, i) => `[${i}:a]adelay=${Math.round(s.start * 1000 + 250)}:all=1[v${i}]`).join(";") + `;${scenes.map((_, i) => `[v${i}]`).join("")}amix=inputs=${scenes.length}:normalize=0,apad,atrim=0:${TOTAL},loudnorm=I=-16:TP=-1.5[o]`, "-map", "[o]", "-ar", "48000", voice]);
const bed = join(TMP, "bed.wav");
ff(["-f", "lavfi", "-i", `aevalsrc='0.05*sin(2*PI*110*t)*(0.6+0.4*sin(2*PI*0.2*t))+0.035*sin(2*PI*164.81*t)*(0.6+0.4*sin(2*PI*0.13*t))+0.025*sin(2*PI*220*t)+0.02*sin(2*PI*329.63*t)*(0.5+0.5*sin(2*PI*0.5*t))':s=48000:d=${TOTAL}`, "-af", `afade=t=in:d=1.2,afade=t=out:st=${TOTAL - 1.5}:d=1.5,lowpass=f=1800`, "-ac", "2", bed]);
const mix = join(TMP, "mix.wav");
ff(["-i", voice, "-i", bed, "-filter_complex", "[0:a]aformat=channel_layouts=stereo[v];[1:a]volume=0.55[b];[v][b]amix=inputs=2:normalize=0:duration=first[o]", "-map", "[o]", "-ar", "48000", mix]);

// 3. Subtitles.
const srtTime = (x) => { const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), s = Math.floor(x % 60), ms = Math.round((x % 1) * 1000); return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`; };
writeFileSync(join(OUT, "pulse7-promo.en.srt"), scenes.map((s, i) => `${i + 1}\n${srtTime(s.start + 0.25)} --> ${srtTime(Math.min(s.end, s.start + 0.25 + s.voDur))}\n${s.sub}\n`).join("\n"));

// 4. Frames → MP4 per format.
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const browser = await chromium.launch();
for (const f of FORMATS.filter((x) => !only || x.id.startsWith(only))) {
  const page = await browser.newPage({ viewport: { width: Math.min(f.W, 1920), height: Math.min(f.H, 1920) } });
  await page.goto(pathToFileURL(join(here, "promo.html")).href);
  await page.evaluate((o) => window.setup(o), { W: f.W, H: f.H, scenes: scenes.map(({ wav, ...s }) => s) });
  const silent = join(TMP, `${f.id}.mp4`);
  const enc = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart", silent], { stdio: ["pipe", "inherit", "inherit"] });
  const frames = Math.round(TOTAL * FPS);
  const started = Date.now();
  for (let i = 0; i < frames; i++) {
    const url = await page.evaluate((tt) => window.frameJpeg(tt, 0.92), i / FPS);
    const buf = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    if (!enc.stdin.write(buf)) await new Promise((r) => enc.stdin.once("drain", r));
    if (i === Math.round(scenes[0].end * FPS) - 6) writeFileSync(join(OUT, `pulse7-${f.id}-thumbnail.jpg`), buf);
  }
  enc.stdin.end();
  await new Promise((r) => enc.on("close", r));
  const final = join(OUT, `pulse7-${f.id}.mp4`);
  ff(["-i", silent, "-i", mix, "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", final]);
  const gifW = f.W >= f.H ? 560 : 320;
  ff(["-ss", "0", "-t", String(Math.min(9, TOTAL)), "-i", final, "-vf", `fps=10,scale=${gifW}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`, join(OUT, `pulse7-${f.id}-preview.gif`)]);
  console.log(`${f.id}: ${frames} frames in ${Math.round((Date.now() - started) / 1000)}s → ${final}`);
  await page.close();
}
await browser.close();

// 5. Captions per platform (ready to paste) + manifest.
const LINK = "https://dune-dock.example.com/walkthrough"; // replace with your Pulse7 sales page
const utm = (src) => `${LINK.replace("dune-dock.example.com/walkthrough", "intelsity.example.com/pulse7")}?utm_source=${src}&utm_medium=social&utm_campaign=pulse7-launch`;
const CAPTIONS = {
  tiktok: { file: "vertical-9x16", text: `Your social media, run by 7 AI agents 🤖📈 Research → video → posted to 6 platforms → every comment answered → meetings booked. Comment DEMO and we'll show you.\n\n#AIagents #socialmediamarketing #smallbusiness #dubai #marketingautomation`, title: null },
  instagram: { file: "vertical-9x16", text: `Seven AI agents. One growth loop.\n\nPulse7 researches what your audience wants, writes and renders the video, posts it to TikTok, Instagram, X, YouTube, LinkedIn and Pinterest, answers every comment and books the meeting. In English and Arabic.\n\nComment DEMO and we'll send you a walkthrough.\n\nسبعة وكلاء ذكاء اصطناعي يديرون حساباتك على وسائل التواصل: من البحث إلى الفيديو إلى النشر والرد وحجز الاجتماعات. علّق بكلمة DEMO.\n\n#AIagents #socialmediamarketing #dubaibusiness #uaesme #marketingautomation #reels`, title: null },
  youtube: { file: "vertical-9x16", title: "7 AI agents run your social media (research → video → leads) #Shorts", text: `Pulse7 by Intelsity: seven AI agents that research, write, render, publish to 6 platforms, reply to every comment and book meetings.\n\nSee it work: ${utm("youtube")}\n\n#Shorts #AIagents #marketingautomation` },
  x: { file: "square-1x1", text: `Your social media, run by 7 AI agents.\n\nResearch → video → 6 platforms → replies → booked meetings.\n\nReply DEMO to see it work. ${utm("x")}`, title: null },
  linkedin: { file: "square-1x1", text: `Most teams lose hours every week researching, writing, editing, posting and answering comments across six platforms.\n\nPulse7 by Intelsity hands that to seven AI agents:\n1. Research finds what your audience wants, with sources\n2. Content writes hooks, scripts and captions in English and Arabic\n3. Production renders the video with voiceover and subtitles\n4. Distribution posts to TikTok, Instagram, X, YouTube, LinkedIn and Pinterest\n5. Engagement answers comments and hands complaints to a person\n6. Analytics measures what worked and proposes the next test\n7. Monetization books the meeting and tracks the pipeline\n\nNothing goes out without your approval unless you set the rules.\n\nComment DEMO for a walkthrough: ${utm("linkedin")}\n\n#AI #MarketingAutomation #SocialMediaMarketing #UAE`, title: null },
  pinterest: { file: "pin-2x3", title: "7 AI agents that run your social media", text: `How Pulse7 turns one brief into posts on six platforms, replies to every comment and books meetings. A practical look at AI marketing automation for small businesses.\n\n#marketingtips #smallbusinesstips #aitools`, link: utm("pinterest") },
};
const kitJson = { generated: new Date().toISOString(), totalSec: TOTAL, voice: `flite ${VOICE} (synthetic placeholder; swap for a brand voice)`, scenes: scenes.map(({ wav, ...s }) => s), formats: FORMATS, captions: CAPTIONS };
writeFileSync(join(OUT, "kit.json"), JSON.stringify(kitJson, null, 2));
const md = [`# Pulse7 launch kit · ready to publish`, ``, `Generated ${new Date().toUTCString()} · ${TOTAL}s · Spokecast voice: flite ${VOICE} (synthetic placeholder)`, ``, `## Files`, ...FORMATS.map((f) => `- **${f.id}** (${f.W}×${f.H}) for ${f.for.join(", ")}: \`pulse7-${f.id}.mp4\`, thumbnail \`pulse7-${f.id}-thumbnail.jpg\`, preview \`pulse7-${f.id}-preview.gif\``), `- Voiceover only: \`pulse7-spokecast-voiceover.wav\``, `- Subtitles: \`pulse7-promo.en.srt\``, ``, `## Spokecast script`, ...scenes.map((s) => `- ${s.start.toFixed(1)}–${s.end.toFixed(1)}s · ${s.sub}`), ``, `## Captions`, ...Object.entries(CAPTIONS).flatMap(([p, c]) => [``, `### ${p[0].toUpperCase() + p.slice(1)} · use \`pulse7-${c.file}.mp4\``, ...(c.title ? [`**Title:** ${c.title}`, ``] : []), "```", c.text, "```", ...(c.link ? [`**Link:** ${c.link}`] : [])]), ``, `Replace the placeholder links (intelsity.example.com) with your real sales page before posting.`].join("\n");
writeFileSync(join(OUT, "PUBLISH-KIT.md"), md);
for (const [p, c] of Object.entries(CAPTIONS)) writeFileSync(join(OUT, `caption-${p}.txt`), (c.title ? `${c.title}\n\n` : "") + c.text + (c.link ? `\n\n${c.link}` : "") + "\n");
console.log("kit written to", OUT);
void readFileSync;
