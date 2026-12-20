// Stripe implementation of the BillingPort: products, prices, payment links and
// subscription Checkout Sessions, plus webhook signature verification.
import Stripe from "stripe";
import { ProviderError, RateLimitError } from "../core/errors.js";
import type { BillingPort } from "../core/providers/ports.js";
import type { BillingEvent } from "../core/billing.js";

function wrap(e: unknown): never {
  if (e instanceof Stripe.errors.StripeRateLimitError) throw new RateLimitError(5000, "Stripe rate limit");
  if (e instanceof Stripe.errors.StripeAuthenticationError) throw new ProviderError("Stripe rejected the API key. Check the secret key in settings.", false);
  if (e instanceof Stripe.errors.StripeConnectionError) throw new ProviderError("Could not reach Stripe", true);
  if (e instanceof Stripe.errors.StripeError) throw new ProviderError(`Stripe: ${e.message}`, (e.statusCode ?? 500) >= 500);
  throw e;
}

export class StripeBilling implements BillingPort {
  readonly name = "stripe";
  private stripe: Stripe;
  private cachedMode: "test" | "live" | null = null;

  constructor(secretKey: string, private webhookSecret: string | null) {
    this.stripe = new Stripe(secretKey, { apiVersion: "2025-02-24.acacia", maxNetworkRetries: 2, appInfo: { name: "Pulse7 by Intelsity" } });
  }

  async mode() {
    if (this.cachedMode) return this.cachedMode;
    try {
      const b = await this.stripe.balance.retrieve();
      this.cachedMode = b.livemode ? "live" : "test";
      return this.cachedMode;
    } catch (e) {
      return wrap(e);
    }
  }

  async createPaymentLink(input: { amountMinor: number; currency: string; description: string; idempotencyKey: string }) {
    try {
      const price = await this.stripe.prices.create({ unit_amount: input.amountMinor, currency: input.currency.toLowerCase(), product_data: { name: input.description.slice(0, 200) } }, { idempotencyKey: `${input.idempotencyKey}:price` });
      const link = await this.stripe.paymentLinks.create({ line_items: [{ price: price.id, quantity: 1 }] }, { idempotencyKey: `${input.idempotencyKey}:link` });
      return { id: link.id, url: link.url };
    } catch (e) {
      return wrap(e);
    }
  }

  async syncPlan({ plan, workspaceId, successUrl }: Parameters<BillingPort["syncPlan"]>[0]) {
    try {
      const mode = await this.mode();
      const meta = { pulse7_plan: plan.key, pulse7_workspace: workspaceId };
      const description = [plan.tagline, ...plan.features].filter(Boolean).join(" · ").slice(0, 500) || undefined;
      const product = plan.stripe.productId
        ? await this.stripe.products.update(plan.stripe.productId, { name: `Pulse7 ${plan.name}`, description, metadata: meta })
        : await this.stripe.products.create({ name: `Pulse7 ${plan.name}`, description, metadata: meta }, { idempotencyKey: `pulse7:product:${workspaceId}:${plan.key}` });
      // Stripe prices are immutable: reuse the current price only if amount, currency and interval are unchanged.
      let priceId = plan.stripe.priceId;
      if (priceId) {
        const cur = await this.stripe.prices.retrieve(priceId);
        if (!cur.active || cur.unit_amount !== plan.priceMinor || cur.currency !== plan.currency.toLowerCase() || cur.recurring?.interval !== plan.interval) priceId = null;
      }
      let paymentLinkId = plan.stripe.paymentLinkId, paymentLinkUrl = plan.stripe.paymentLinkUrl;
      if (!priceId) {
        const price = await this.stripe.prices.create({ product: product.id, unit_amount: plan.priceMinor, currency: plan.currency.toLowerCase(), recurring: { interval: plan.interval }, metadata: meta });
        await this.stripe.products.update(product.id, { default_price: price.id });
        if (plan.stripe.priceId) await this.stripe.prices.update(plan.stripe.priceId, { active: false }).catch(() => undefined);
        if (plan.stripe.paymentLinkId) await this.stripe.paymentLinks.update(plan.stripe.paymentLinkId, { active: false }).catch(() => undefined);
        priceId = price.id;
        paymentLinkId = null;
      }
      if (!paymentLinkId) {
        const link = await this.stripe.paymentLinks.create({
          line_items: [{ price: priceId, quantity: 1 }], metadata: meta, subscription_data: { metadata: meta },
          after_completion: { type: "redirect", redirect: { url: successUrl.includes("?") ? `${successUrl}&plan=${plan.key}` : `${successUrl}?plan=${plan.key}` } },
          allow_promotion_codes: true,
        });
        paymentLinkId = link.id;
        paymentLinkUrl = link.url;
      }
      return { productId: product.id, priceId, paymentLinkId: paymentLinkId!, paymentLinkUrl: paymentLinkUrl!, mode };
    } catch (e) {
      return wrap(e);
    }
  }

  async createCheckout(input: Parameters<BillingPort["createCheckout"]>[0]) {
    if (!input.plan.stripe.priceId) throw new ProviderError("This plan has not been published to Stripe yet. Use Save and publish in Plans & Pricing.", false);
    try {
      const session = await this.stripe.checkout.sessions.create(
        {
          mode: "subscription",
          line_items: [{ price: input.plan.stripe.priceId, quantity: 1 }],
          success_url: `${input.successUrl}${input.successUrl.includes("?") ? "&" : "?"}session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: input.cancelUrl,
          customer_email: input.email ?? undefined,
          metadata: input.metadata,
          subscription_data: { metadata: input.metadata },
          allow_promotion_codes: true,
          billing_address_collection: "auto",
        },
        { idempotencyKey: input.idempotencyKey },
      );
      return { id: session.id, url: session.url!, mode: session.livemode ? ("live" as const) : ("test" as const) };
    } catch (e) {
      return wrap(e);
    }
  }

  /** Verify the Stripe-Signature header over the raw body and return a normalized event. */
  parseWebhook(rawBody: string, signature: string | null): BillingEvent {
    if (!this.webhookSecret) throw new ProviderError("Stripe webhook secret is not configured (STRIPE_WEBHOOK_SECRET)", false);
    const ev = this.stripe.webhooks.constructEvent(rawBody, signature ?? "", this.webhookSecret, 300);
    return { id: ev.id, type: ev.type, livemode: ev.livemode, object: ev.data.object as unknown as Record<string, unknown> };
  }
}
