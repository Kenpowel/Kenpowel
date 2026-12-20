// Plans, pricing publication and subscriptions. The website shows only
// published plan fields; admins edit a draft, then "Save and publish" syncs
// the plan to the billing provider (Stripe) and makes it live.
import type { Ctx } from "./context.js";
import { Repo, require as requirePerm, systemCtx } from "./context.js";
import type { Deps } from "./deps.js";
import { repoFor } from "./deps.js";
import { AppError } from "./errors.js";
import { UniqueViolation } from "./store.js";
import type { Plan, PlanFields, Subscription } from "./types.js";
import { isoNow } from "./util.js";

export const DEFAULT_PLANS: (PlanFields & { key: string; sort: number })[] = [
  {
    key: "starter", sort: 1, name: "Starter", tagline: "For one brand getting started", priceMinor: 149900, currency: "AED", interval: "month",
    features: ["1 brand, 3 platforms", "12 videos a month", "Assisted mode with approvals", "Social inbox and CRM"], highlighted: false, contactOnly: false, active: true, ctaLabel: "Start Starter",
  },
  {
    key: "growth", sort: 2, name: "Growth", tagline: "All six platforms, fully automated", priceMinor: 399900, currency: "AED", interval: "month",
    features: ["1 brand, all 6 platforms", "40 videos a month, English and Arabic", "Automated mode with your rules", "Booking and payment links"], highlighted: true, contactOnly: false, active: true, ctaLabel: "Start Growth",
  },
  {
    key: "agency", sort: 3, name: "Agency", tagline: "Many brands, your own systems", priceMinor: 0, currency: "AED", interval: "month",
    features: ["Unlimited brands and workspaces", "Roles for reviewers and community managers", "Your CRM, calendar and billing", "Dedicated onboarding"], highlighted: false, contactOnly: true, active: true, ctaLabel: "Talk to Intelsity",
  },
];

const FIELDS: (keyof PlanFields)[] = ["name", "tagline", "priceMinor", "currency", "interval", "features", "highlighted", "contactOnly", "active", "ctaLabel"];
const pick = (p: PlanFields): PlanFields => Object.fromEntries(FIELDS.map((k) => [k, p[k]])) as unknown as PlanFields;

export function seedPlans(repo: Repo) {
  for (const d of DEFAULT_PLANS) {
    if (repo.one("plans", { key: d.key })) continue;
    repo.insert("plans", { ...d, draft: null, publishedAt: isoNow(), stripe: { productId: null, priceId: null, paymentLinkId: null, paymentLinkUrl: null, mode: null, syncedAt: null, error: null } });
  }
}

export function listPlans(deps: Deps, ctx: Ctx) {
  const repo = repoFor(deps, ctx);
  return repo.find("plans", {}, { orderBy: "sort" });
}

/** What the public website renders: published fields only, no drafts or internal ids. */
export function publicPlans(deps: Deps, workspaceId: string) {
  const repo = new Repo(deps.store, systemCtx(workspaceId, "website"));
  return repo.find("plans", { active: true }, { orderBy: "sort" }).map((p) => ({
    key: p.key, name: p.name, tagline: p.tagline, priceMinor: p.priceMinor, currency: p.currency, interval: p.interval, features: p.features,
    highlighted: p.highlighted, contactOnly: p.contactOnly, ctaLabel: p.ctaLabel, paymentLinkUrl: p.contactOnly ? null : p.stripe.paymentLinkUrl, mode: p.stripe.mode,
  }));
}

export function savePlanDraft(deps: Deps, ctx: Ctx, key: string, patch: Partial<PlanFields>) {
  requirePerm(ctx, "workspace.admin");
  const repo = repoFor(deps, ctx);
  const plan = repo.one("plans", { key });
  if (!plan) throw new AppError("not_found", `No plan ${key}`);
  if (patch.priceMinor !== undefined && (!Number.isInteger(patch.priceMinor) || patch.priceMinor < 0)) throw new AppError("validation_failed", "Price must be a whole number of fils/cents");
  const draft = { ...pick(plan.draft ?? plan), ...patch };
  if (!draft.contactOnly && draft.priceMinor < 100) throw new AppError("validation_failed", "Paid plans need a price of at least 1.00");
  repo.audit("pricing.draft_saved", "plan", plan.id, { key, fields: Object.keys(patch) });
  return repo.update("plans", plan.id, { draft });
}

export function resetPlans(deps: Deps, ctx: Ctx) {
  requirePerm(ctx, "workspace.admin");
  const repo = repoFor(deps, ctx);
  return repo.tx(() => {
    seedPlans(repo);
    for (const d of DEFAULT_PLANS) {
      const plan = repo.one("plans", { key: d.key })!;
      repo.update("plans", plan.id, { draft: pick(d), sort: d.sort });
    }
    repo.audit("pricing.reset_to_defaults", "plan", "all", {});
    return repo.find("plans", {}, { orderBy: "sort" });
  });
}

/** Save and publish: apply drafts, sync each paid plan to the billing provider, then make it live on the website. */
export async function publishPlans(deps: Deps, ctx: Ctx, successUrl: string) {
  requirePerm(ctx, "workspace.admin");
  const repo = repoFor(deps, ctx);
  const plans = repo.find("plans", {}, { orderBy: "sort" });
  const results: { key: string; ok: boolean; error: string | null; priceChanged: boolean }[] = [];
  for (const p of plans) {
    const next: Plan = { ...p, ...(p.draft ?? {}) };
    const changed = !!p.draft || !p.stripe.priceId;
    if (!changed && !next.contactOnly) { results.push({ key: p.key, ok: true, error: null, priceChanged: false }); continue; }
    try {
      let stripe = p.stripe;
      if (!next.contactOnly && next.active) {
        const r = await deps.ports.billing.syncPlan({ plan: next, workspaceId: ctx.workspaceId, successUrl });
        stripe = { productId: r.productId, priceId: r.priceId, paymentLinkId: r.paymentLinkId, paymentLinkUrl: r.paymentLinkUrl, mode: r.mode, syncedAt: isoNow(), error: null };
      }
      repo.update("plans", p.id, { ...(p.draft ?? {}), draft: null, publishedAt: isoNow(), stripe });
      results.push({ key: p.key, ok: true, error: null, priceChanged: stripe.priceId !== p.stripe.priceId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      repo.update("plans", p.id, { stripe: { ...p.stripe, error: msg } });
      results.push({ key: p.key, ok: false, error: msg, priceChanged: false });
    }
  }
  repo.audit("pricing.published", "plan", "all", { results });
  return { results, plans: repo.find("plans", {}, { orderBy: "sort" }) };
}

export async function startCheckout(deps: Deps, workspaceId: string, input: { planKey: string; email?: string | null; successUrl: string; cancelUrl: string; source: string }) {
  const repo = new Repo(deps.store, systemCtx(workspaceId, "checkout"));
  const plan = repo.one("plans", { key: input.planKey });
  if (!plan || !plan.active || plan.publishedAt === null) throw new AppError("not_found", "That plan is not available");
  if (plan.contactOnly) throw new AppError("validation_failed", "This plan is sold through Intelsity sales, not online checkout");
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const session = await deps.ports.billing.createCheckout({
    plan, email: input.email ?? null, successUrl: input.successUrl, cancelUrl: input.cancelUrl,
    metadata: { pulse7_plan: plan.key, pulse7_workspace: workspaceId, source: input.source.slice(0, 40) }, idempotencyKey: `checkout:${plan.key}:${nonce}`,
  });
  repo.insert("subscriptions", {
    planKey: plan.key, planName: plan.name, email: input.email ?? null, customerName: null, stripeCustomerId: null, stripeSubscriptionId: null, checkoutSessionId: session.id,
    status: "checkout_started", amountMinor: plan.priceMinor, currency: plan.currency, mode: session.mode, currentPeriodEnd: null, source: input.source.slice(0, 40),
  });
  repo.audit("billing.checkout_started", "plan", plan.id, { planKey: plan.key, mode: session.mode, source: input.source });
  return { url: session.url, sessionId: session.id, mode: session.mode };
}

/** Normalized billing event (from a verified Stripe webhook, or the fixture simulator). */
export interface BillingEvent {
  id: string;
  type: string;
  livemode: boolean;
  object: Record<string, unknown>;
}

const STATUS: Record<string, Subscription["status"]> = { active: "active", trialing: "trialing", past_due: "past_due", unpaid: "past_due", canceled: "canceled", incomplete: "incomplete", incomplete_expired: "canceled" };

/** Apply a provider event exactly once (event ids are recorded); unknown event types are acknowledged and ignored. */
export function handleBillingEvent(deps: Deps, workspaceId: string, ev: BillingEvent): { status: "applied" | "duplicate" | "ignored"; subscriptionId?: string } {
  const repo = new Repo(deps.store, systemCtx(workspaceId, "billing"));
  return repo.tx(() => {
    try {
      repo.insert("webhook_deliveries", { provider: "stripe", deliveryId: ev.id, receivedAt: isoNow(), status: "accepted", payloadHash: ev.type });
    } catch (e) {
      if (e instanceof UniqueViolation) return { status: "duplicate" as const };
      throw e;
    }
    const o = ev.object;
    const str = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "id" in v ? String((v as { id: unknown }).id) : null);
    if (ev.type === "checkout.session.completed") {
      const meta = (o.metadata ?? {}) as Record<string, string>;
      const linkId = str(o.payment_link);
      const plan = (meta.pulse7_plan && repo.one("plans", { key: meta.pulse7_plan })) || (linkId ? repo.find("plans").find((p) => p.stripe.paymentLinkId === linkId) : null) || null;
      const details = (o.customer_details ?? {}) as { email?: string; name?: string };
      const sessionId = String(o.id);
      const fields = {
        status: "active" as const, email: details.email ?? (o.customer_email as string | null) ?? null, customerName: details.name ?? null,
        stripeCustomerId: str(o.customer), stripeSubscriptionId: str(o.subscription), amountMinor: Number(o.amount_total ?? plan?.priceMinor ?? 0), currency: String(o.currency ?? plan?.currency ?? "aed").toUpperCase(),
      };
      let sub = repo.one("subscriptions", { checkoutSessionId: sessionId });
      if (sub) sub = repo.update("subscriptions", sub.id, fields);
      else sub = repo.insert("subscriptions", { ...fields, planKey: plan?.key ?? "unknown", planName: plan?.name ?? "Unknown plan", checkoutSessionId: sessionId, mode: ev.livemode ? "live" : deps.ports.billing.name.includes("fixture") ? "fixture" : "test", currentPeriodEnd: null, source: linkId ? "payment-link" : "checkout" });
      repo.audit("billing.subscription_started", "subscription", sub.id, { planKey: sub.planKey, mode: sub.mode });
      return { status: "applied" as const, subscriptionId: sub.id };
    }
    if (ev.type.startsWith("customer.subscription.")) {
      const sub = repo.one("subscriptions", { stripeSubscriptionId: String(o.id) });
      if (!sub) return { status: "ignored" as const };
      const end = typeof o.current_period_end === "number" ? new Date(o.current_period_end * 1000).toISOString() : sub.currentPeriodEnd;
      const status = ev.type === "customer.subscription.deleted" ? "canceled" : STATUS[String(o.status)] ?? sub.status;
      repo.update("subscriptions", sub.id, { status, currentPeriodEnd: end });
      repo.audit("billing.subscription_updated", "subscription", sub.id, { status });
      return { status: "applied" as const, subscriptionId: sub.id };
    }
    if (ev.type === "invoice.payment_failed") {
      const sub = repo.one("subscriptions", { stripeSubscriptionId: str(o.subscription) ?? "" });
      if (!sub) return { status: "ignored" as const };
      repo.update("subscriptions", sub.id, { status: "past_due" });
      repo.audit("billing.payment_failed", "subscription", sub.id, {});
      return { status: "applied" as const, subscriptionId: sub.id };
    }
    return { status: "ignored" as const };
  });
}

export function listSubscriptions(deps: Deps, ctx: Ctx) {
  const repo = repoFor(deps, ctx);
  const rows = repo.find("subscriptions", {}, { orderBy: "createdAt", desc: true });
  const mrr = new Map<string, number>();
  for (const s of rows) if (s.status === "active" || s.status === "trialing") mrr.set(s.currency, (mrr.get(s.currency) ?? 0) + s.amountMinor);
  return { items: rows, monthlyRecurring: [...mrr].map(([currency, minor]) => ({ currency, minor })) };
}
