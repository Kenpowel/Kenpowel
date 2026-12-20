// Browser end-to-end: sign in, run the demo from the UI, visit every page, fail on console errors.
// Usage: npm run e2e  (expects the server on PULSE7_URL, default http://localhost:3456)
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { mkdirSync } from "node:fs";

const BASE = process.env.PULSE7_URL ?? "http://localhost:3456";
const OUT = process.env.SHOTS ?? "test-results";
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
let signedIn = false;
page.on("console", (m) => m.type() === "error" && !/fonts\.(googleapis|gstatic)/.test(m.text()) && (signedIn || !/401/.test(m.text())) && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
page.on("response", (r) => r.status() >= 400 && signedIn && errors.push(`HTTP ${r.status()} ${r.url()}`));

await page.goto(BASE);
await page.getByRole("button", { name: /Layla Haddad/ }).click();
await page.getByText("Here's what needs you today").waitFor();
signedIn = true;
await page.goto(`${BASE}/#demo`);
const runBtn = page.getByRole("button", { name: /Run demo|Continue demo/ });
await runBtn.click();
await page.waitForFunction(() => document.querySelectorAll('.stepi[data-done="true"]').length === 11, null, { timeout: 60_000 });
console.log("demo: 11/11 steps done in the UI");
await page.getByRole("button", { name: /Replay side effects/ }).click();
await page.getByText("0 duplicates created").waitFor({ timeout: 20_000 });
console.log("replay: 0 duplicates");
await page.screenshot({ path: `${OUT}/demo.png`, fullPage: true });

const pages = ["checklist", "overview", "campaigns", "research", "studio", "calendar", "approvals", "inbox", "analytics", "crm", "integrations", "jobs", "assets", "plans", "screens", "settings"];
for (const p of pages) {
  await page.goto(`${BASE}/#${p}`);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/${p}.png`, fullPage: true });
}
const campaignHref = await page.goto(`${BASE}/#campaigns`).then(() => page.locator('a[href^="#workflow/"]').first().getAttribute("href"));
for (const st of ["research", "content", "production", "distribution", "engagement", "analytics", "monetization"]) {
  await page.goto(`${BASE}/${campaignHref}/${st}`);
  await page.waitForTimeout(700);
  if (st === "production" || st === "content") await page.screenshot({ path: `${OUT}/workflow-${st}.png`, fullPage: true });
}
// Customer view: comment as a customer on X, get the reply, book a slot
await page.goto(`${BASE}/#customer`);
const xLabel = (await page.locator("#c-plat option").allTextContents()).find((t) => t.startsWith("X"));
await page.selectOption("#c-plat", { label: xLabel });
await page.locator(".cphone .composer button").click();
await page.locator(".cphone .bubble.out button").first().waitFor({ timeout: 20_000 });
await page.locator(".cphone .bubble.out button").first().click();
await page.getByText("You’re booked").waitFor({ timeout: 15_000 });
await page.screenshot({ path: `${OUT}/customer.png`, fullPage: true });
console.log("customer: comment → reply → booked");
await page.getByRole("tab", { name: "Client results portal" }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: `${OUT}/client-portal.png`, fullPage: true });

// Plans & Pricing: edit a draft, publish, buy through the simulated Stripe checkout
await page.goto(`${BASE}/#plans`);
await page.fill("#starter-price", "1799");
await page.locator("article", { has: page.locator("#starter-price") }).getByRole("button", { name: "Save draft" }).click();
await page.getByText("unpublished changes").first().waitFor();
await page.getByRole("button", { name: /Save and publish/ }).click();
await page.getByText("Published to Stripe and the website").waitFor({ timeout: 15_000 });
const pub = await page.evaluate(() => fetch("/api/public/plans").then((r) => r.json()));
if (pub[0].priceMinor !== 179900) throw new Error("published price not live");
await page.screenshot({ path: `${OUT}/plans.png`, fullPage: true });
await page.goto(`${BASE}/#checkout-sim/plink_growth`);
await page.getByRole("button", { name: "Pay (simulated)" }).click();
await page.getByText("Welcome to Pulse7").waitFor({ timeout: 10_000 });
console.log("pricing: draft → publish → simulated purchase");

// AIXO preview + confirm
await page.goto(`${BASE}/#overview`);
await page.fill("#aixo-input", "Hey AIXO, draft next week's logistics campaign");
await page.getByRole("button", { name: "Preview" }).click();
await page.getByRole("dialog", { name: "AIXO action preview" }).waitFor();
await page.screenshot({ path: `${OUT}/aixo.png` });
await page.getByRole("button", { name: "Confirm" }).click();
await page.waitForURL(/#workflow\//);
console.log("aixo: campaign created from command");

const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
phone.on("pageerror", (e) => errors.push(String(e)));
await phone.context().addCookies(await page.context().cookies());
for (const p of ["overview", "demo", "inbox", "customer", "assets", "settings"]) {
  await phone.goto(`${BASE}/#${p}`);
  await phone.waitForTimeout(900);
  if (!(await phone.locator(".tabbar").isVisible())) errors.push(`phone ${p}: bottom tab bar not visible`);
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) errors.push(`horizontal overflow on phone ${p}: ${overflow}px`);
  await phone.screenshot({ path: `${OUT}/phone-${p}.png`, fullPage: true });
}
await phone.getByRole("button", { name: "More" }).click();
await phone.getByRole("dialog", { name: "All sections" }).waitFor();
await phone.screenshot({ path: `${OUT}/phone-more.png` });
await browser.close();
if (errors.length) {
  console.error("UI errors:\n" + errors.join("\n"));
  process.exit(1);
}
console.log(`ui e2e ok · screenshots in ${OUT}/`);
