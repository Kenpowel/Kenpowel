// Builds the deployable website bundle for intelsity.com/products.
//   node scripts/build-site.mjs [--api https://app.intelsity.com] [--out dist/site]
// Output: <out>/products/index.html (+ media/). The published plans and their
// Stripe payment links are read from the Pulse7 database and baked in, so the
// page can take payments even as a plain static page. With --api the page also
// fetches live prices and opens Stripe Checkout through the Pulse7 server.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const api = arg("--api", process.env.PULSE7_SITE_API ?? "");
const out = resolve(root, arg("--out", "dist/site"));
const db = resolve(root, process.env.PULSE7_DB ?? "data/pulse7.db");
const base = arg("--base", "https://intelsity.com/products");

let plans = null;
if (existsSync(db)) {
  const d = new DatabaseSync(db, { readOnly: true });
  try {
    plans = d.prepare("SELECT data FROM plans ORDER BY json_extract(data, '$.sort')").all().map((r) => JSON.parse(r.data)).filter((p) => p.active).map((p) => ({
      key: p.key, name: p.name, tagline: p.tagline, priceMinor: p.priceMinor, currency: p.currency, interval: p.interval, features: p.features,
      highlighted: p.highlighted, contactOnly: p.contactOnly, ctaLabel: p.ctaLabel, paymentLinkUrl: p.contactOnly || !p.stripe?.paymentLinkUrl?.startsWith("https://") ? null : p.stripe.paymentLinkUrl,
    }));
  } catch { plans = null; } finally { d.close(); }
}
const config = { api, source: "intelsity-products", successUrl: `${base}?checkout=success`, cancelUrl: `${base}?checkout=cancelled#pricing`, ...(plans?.length ? { plans } : {}) };
const html = readFileSync(join(root, "site/index.html"), "utf8").replace(/\/\*PULSE7_CONFIG\*\/[\s\S]*?\/\*END_PULSE7_CONFIG\*\//, `/*PULSE7_CONFIG*/${JSON.stringify(config)}/*END_PULSE7_CONFIG*/`);
const dir = join(out, "products");
mkdirSync(join(dir, "media"), { recursive: true });
writeFileSync(join(dir, "index.html"), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n${html.replace("</style>", "</style>\n</head><body>")}\n</body></html>\n`);
for (const f of ["pulse7-landscape-16x9.mp4", "pulse7-landscape-16x9-thumbnail.jpg"]) {
  const src = join(root, "marketing/kit", f);
  if (existsSync(src)) copyFileSync(src, join(dir, "media", f));
  else console.warn(`missing ${f}: run node marketing/render/render.mjs --only landscape`);
}
console.log(`products page → ${dir}/index.html`);
console.log(`  api: ${api || "(none: static page, uses baked plans and Stripe payment links)"}`);
console.log(`  plans: ${(plans ?? []).map((p) => `${p.key}${p.paymentLinkUrl ? " (stripe link)" : ""}`).join(", ") || "defaults (no published plans found)"}`);
