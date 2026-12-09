// Build: server processes, web app, tests, and (with --static) a single-file browser demo.
import { build } from "esbuild";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";

const args = new Set(process.argv.slice(2));
const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&family=Noto+Sans+Arabic:wght@400;600&family=Sora:wght@500;600;700&family=Unbounded:wght@600;700;800;900&display=swap">`;
const common = { bundle: true, sourcemap: false, logLevel: "warning", target: "es2022" };

async function server() {
  await build({ ...common, entryPoints: ["web", "worker", "scheduler", "migrate", "seed"].map((n) => `src/server/${n}.ts`), outdir: "dist/server", platform: "node", format: "esm", packages: "external" });
}

async function web() {
  rmSync("dist/web", { recursive: true, force: true });
  await build({ ...common, entryPoints: { app: "src/web/main.tsx" }, outdir: "dist/web", platform: "browser", format: "esm", jsx: "automatic", minify: true, define: { "process.env.NODE_ENV": '"production"' }, loader: { ".css": "css" } });
  writeFileSync("dist/web/app.css", readFileSync("src/web/styles.css"));
  writeFileSync("dist/web/index.html", `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Pulse7 by Intelsity</title><meta name="description" content="Seven-agent social media growth engine">${FONTS}<link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
}

async function tests() {
  rmSync("dist/tests", { recursive: true, force: true });
  const files = readdirSync("tests").filter((f) => f.endsWith(".test.ts")).map((f) => `tests/${f}`);
  await build({ ...common, entryPoints: files, outdir: "dist/tests", platform: "node", format: "esm", packages: "external" });
}

async function staticDemo() {
  const out = await build({ ...common, entryPoints: ["src/web/main.tsx"], write: false, platform: "browser", format: "iife", jsx: "automatic", minify: true, define: { "process.env.NODE_ENV": '"production"' } });
  const js = out.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const css = readFileSync("src/web/styles.css", "utf8");
  mkdirSync("dist/static", { recursive: true });
  const page = `<title>Pulse7 by Intelsity</title>
${FONTS}
<style>${css}
body { padding-left: 0; padding-right: 0; }
</style>
<div id="root"></div>
<script>window.PULSE7_STATIC = true;</script>
<script>${js}</script>
`;
  writeFileSync("dist/static/pulse7.html", page);
  console.log(`dist/static/pulse7.html ${(page.length / 1024).toFixed(0)} KB`);
}

if (args.has("--static")) await staticDemo();
else {
  await Promise.all([server(), web(), args.has("--tests") ? tests() : null]);
}
console.log("build ok");
