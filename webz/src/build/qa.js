// Automated QA gate for generated sites. A site must pass before it can be previewed or deployed.
import { createRequire } from 'node:module';

export function staticQa(html) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok, detail });
  add('doctype', /^<!doctype html>/i.test(html.trim()));
  add('title', /<title>[^<]{5,}<\/title>/.test(html));
  add('meta_description', /<meta name="description" content="[^"]{20,}"/.test(html));
  add('viewport', /name="viewport"/.test(html));
  add('h1_single', (html.match(/<h1\b/g) || []).length === 1);
  const text = html.replace(/<script[\s\S]*?<\/script>/g, '');
  add('no_placeholders', !/lorem ipsum|\{\{|\[object Object\]/i.test(text) && !/\b(undefined|NaN|null)\b/.test(text));
  add('contact_form', /<form[\s\S]*<\/form>/.test(html));
  add('size_under_200kb', Buffer.byteLength(html) < 200_000, `${Math.round(Buffer.byteLength(html) / 1024)}KB`);
  add('no_external_scripts', !/<script[^>]+src=/i.test(html));
  const passed = checks.every(c => c.ok);
  return { passed, checks };
}

// Optional browser QA: renders on mobile + desktop, checks horizontal overflow and console errors, and captures screenshots.
export async function browserQa(html, { screenshotPath } = {}) {
  let pw;
  try { pw = createRequire(import.meta.url)('playwright'); } catch { return { skipped: 'playwright not installed' }; }
  const browser = await pw.chromium.launch();
  try {
    const results = {};
    for (const [name, viewport] of Object.entries({ mobile: { width: 390, height: 844 }, desktop: { width: 1366, height: 900 } })) {
      const page = await browser.newPage({ viewport });
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      await page.route(/maps\.google\.com/, r => r.abort());
      await page.setContent(html, { waitUntil: 'domcontentloaded' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (screenshotPath) await page.screenshot({ path: screenshotPath.replace(/\.png$/, `-${name}.png`), fullPage: false });
      results[name] = { overflow, errors };
      await page.close();
    }
    return { passed: Object.values(results).every(r => !r.overflow && !r.errors.length), results };
  } finally { await browser.close(); }
}
