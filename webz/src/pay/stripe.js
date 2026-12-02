// WEBZ PAY - Stripe Checkout (one-time setup fee + monthly subscription in a single checkout) and webhooks.
// Uses Stripe's REST API directly (form-encoded), so there is no SDK version drift.
import crypto from 'node:crypto';
import config from '../config.js';
import { PLANS, ADDONS } from './plans.js';

export const stripeConfigured = () => !!config.stripe.secretKey;

// Flattens nested objects into Stripe's bracket form encoding.
export function formEncode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export async function stripe(path, body, { method = 'POST', fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.stripe.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body ? formEncode(body).toString() : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Stripe ${res.status}: ${json.error?.message || 'unknown error'}`);
  return json;
}

export function checkoutParams({ plan: planId, addons = [], site, business, email, partnerCode }) {
  const plan = PLANS[planId];
  if (!plan) throw new Error(`Unknown plan ${planId}`);
  const cur = config.brand.currency;
  const items = [
    { price_data: { currency: cur, unit_amount: plan.monthly, recurring: { interval: 'month' },
      product_data: { name: `${plan.name} — managed hosting & maintenance` } }, quantity: 1 },
    { price_data: { currency: cur, unit_amount: plan.setup,
      product_data: { name: `${plan.name} — website development (one-time)` } }, quantity: 1 },
  ];
  for (const a of addons) {
    const ad = ADDONS[a];
    if (ad) items.push({ price_data: { currency: cur, unit_amount: ad.monthly, recurring: { interval: 'month' }, product_data: { name: ad.name } }, quantity: 1 });
  }
  const meta = { site_id: site.id, business_id: business.id, plan: planId, addons: addons.join(','), partner: partnerCode || '' };
  return {
    mode: 'subscription',
    line_items: Object.fromEntries(items.map((it, i) => [i, it])),
    customer_email: email || undefined,
    success_url: `${config.publicUrl}/welcome/${site.slug}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${config.publicUrl}/claim/${site.slug}`,
    allow_promotion_codes: 'true',
    billing_address_collection: 'required',
    tax_id_collection: { enabled: 'true' },
    metadata: meta,
    subscription_data: { metadata: meta },
  };
}

export async function createCheckout(opts) {
  return stripe('checkout/sessions', checkoutParams(opts));
}

export async function createPortalSession(stripeCustomer, returnUrl) {
  return stripe('billing_portal/sessions', { customer: stripeCustomer, return_url: returnUrl });
}

// Stripe webhook signature verification (v1 scheme).
export function verifyWebhook(rawBody, header, secret = config.stripe.webhookSecret, toleranceSec = 300) {
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET not set');
  const parts = Object.fromEntries(String(header || '').split(',').map(p => p.split('=')));
  const sigs = String(header || '').split(',').filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length) throw new Error('Malformed Stripe-Signature header');
  if (Math.abs(Date.now() / 1000 - t) > toleranceSec) throw new Error('Webhook timestamp outside tolerance');
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const ok = sigs.some(s => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) throw new Error('Invalid webhook signature');
  return JSON.parse(rawBody);
}
