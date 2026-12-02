// Contact-form channel: fills the business's own website enquiry form with the preview message.
// Guardrails: respects robots.txt, never attempts CAPTCHA solving, one submission per business,
// identifies the sender honestly, and is OFF unless WEBZ_CONTACT_FORMS_ENABLED=true.
import { createRequire } from 'node:module';
import config from '../config.js';
import { robotsAllows } from './compliance.js';

const CAPTCHA = /recaptcha|hcaptcha|turnstile|captcha|g-recaptcha|cf-challenge/i;
const SKIP_TYPES = ['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'password', 'reset', 'image'];

export function mapFields(fields) {
  // fields: [{ idx, tag, type, name, id, placeholder, label, required }]
  const hay = f => `${f.name} ${f.id} ${f.placeholder} ${f.label}`;
  const pick = (re, types = null) => fields.find(f => (!types || types.includes(f.type)) && re.test(hay(f)));
  const email = fields.find(f => f.type === 'email') || pick(/e-?mail|البريد/i, ['text', '']);
  const phone = fields.find(f => f.type === 'tel') || pick(/phone|mobile|tel\b|whats|هاتف/i, ['text', 'number', '']);
  const message = fields.find(f => f.tag === 'textarea') || pick(/message|comment|enquiry|inquiry|details/i);
  const used = new Set([email, phone, message].filter(Boolean).map(f => f.idx));
  const free = re => fields.find(f => !used.has(f.idx) && ['text', ''].includes(f.type) && f.tag === 'input' && re.test(hay(f)));
  const subject = free(/subject|topic|regarding|موضوع/i);
  if (subject) used.add(subject.idx);
  const company = free(/company|business|organi[sz]ation/i);
  if (company) used.add(company.idx);
  const name = free(/name|الاسم/i);
  return { name, email, phone, subject, company, message };
}

export async function submitContactForm(url, { name, email, phone, subject, message }, { dryRun = true } = {}) {
  if (!config.outreach.contactFormsEnabled) return { ok: false, reason: 'contact_forms_disabled' };
  if (!(await robotsAllows(url))) return { ok: false, reason: 'robots_disallow' };
  let pw;
  try { pw = createRequire(import.meta.url)('playwright'); } catch { return { ok: false, reason: 'playwright_missing' }; }
  const browser = await pw.chromium.launch();
  try {
    const page = await browser.newPage({ userAgent: 'Mozilla/5.0 (compatible; WEBZ/1.0; +https://intelsity.com/webz/bot)' });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const html = await page.content();
    if (CAPTCHA.test(html)) return { ok: false, reason: 'captcha_present' };

    for (const form of await page.$$('form')) {
      const fields = await form.$$eval('input, textarea, select', els => els.map((e, idx) => ({
        idx, tag: e.tagName.toLowerCase(), type: (e.getAttribute('type') || '').toLowerCase(),
        name: e.name || '', id: e.id || '', placeholder: e.placeholder || '', required: e.required,
        label: (e.id && document.querySelector(`label[for="${e.id}"]`)?.textContent) || e.getAttribute('aria-label') || '',
      })));
      const visible = fields.filter(f => !SKIP_TYPES.includes(f.type));
      const m = mapFields(visible);
      if (!m.message || !(m.email || m.phone)) continue;
      // Refuse forms with required fields we cannot truthfully fill.
      const mapped = new Set(Object.values(m).filter(Boolean).map(f => f.idx));
      if (visible.some(f => f.required && !mapped.has(f.idx))) return { ok: false, reason: 'unfillable_required_fields' };

      const inputs = await form.$$('input, textarea, select');
      const fill = async (f, v) => { if (f && v) await inputs[f.idx].fill(String(v)); };
      await fill(m.name, name); await fill(m.email, email); await fill(m.phone, phone);
      await fill(m.subject, subject); await fill(m.company, config.brand.company); await fill(m.message, message);
      const summary = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v ? (v.name || v.id || v.tag) : null]));
      if (dryRun) return { ok: true, dryRun: true, mapped: summary };

      const submit = await form.$('button[type=submit], input[type=submit], button:not([type])');
      if (!submit) return { ok: false, reason: 'no_submit_button' };
      await Promise.all([page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}), submit.click()]);
      return { ok: true, finalUrl: page.url(), mapped: summary };
    }
    return { ok: false, reason: 'no_suitable_form' };
  } catch (e) {
    return { ok: false, reason: `error: ${e.message}` };
  } finally { await browser.close(); }
}
