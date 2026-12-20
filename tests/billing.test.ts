// Plans & pricing publication, checkout and Stripe event handling (simulated Stripe).
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AppError } from "../src/core/errors.js";
import { createEngine } from "../src/core/runtime.js";
import { SEED, seed } from "../src/core/seed.js";

function setup() {
  const e = createEngine({ quiet: true });
  seed(e.store);
  return { e, owner: e.ctxForUser(SEED.users.owner), op: e.ctxForUser(SEED.users.operator), other: e.ctxForUser(SEED.users.other) };
}
const SUCCESS = "https://intelsity.com/products/pulse7/thanks";
async function err(p: Promise<unknown> | (() => unknown)) {
  try { await (typeof p === "function" ? p() : p); } catch (x) { return x instanceof AppError ? x.code : String(x); }
  return "no error";
}

describe("plans and pricing", () => {
  test("default plans are seeded and the website sees published fields only", () => {
    const { e } = setup();
    const plans = e.publicPlans();
    assert.deepEqual(plans.map((p) => p.key), ["starter", "growth", "agency"]);
    assert.equal(plans[0].priceMinor, 149900);
    assert.equal(plans[0].currency, "AED");
    assert.ok(plans.every((p) => !("draft" in p) && !("stripe" in p)));
  });

  test("drafts stay off the website until Save and publish; only owners can change pricing", async () => {
    const { e, owner, op } = setup();
    assert.equal(await err(() => e.savePlanDraft(op, "starter", { priceMinor: 199900 })), "forbidden");
    e.savePlanDraft(owner, "starter", { priceMinor: 199900, features: ["1 brand, 3 platforms", "20 videos a month"] });
    assert.equal(e.publicPlans()[0].priceMinor, 149900, "draft is not live");
    const r = await e.publishPlans(owner, SUCCESS);
    assert.ok(r.results.every((x) => x.ok));
    const pub = e.publicPlans()[0];
    assert.equal(pub.priceMinor, 199900);
    assert.ok(pub.paymentLinkUrl, "paid plans get a payment link");
    assert.equal(e.publicPlans()[2].paymentLinkUrl, null, "contact-only plans have no checkout");
    const audit = e.repo(owner).find("audit_events").map((a) => a.action);
    assert.ok(audit.includes("pricing.draft_saved") && audit.includes("pricing.published"));
  });

  test("a price change creates a new Stripe price; unchanged plans keep theirs", async () => {
    const { e, owner } = setup();
    await e.publishPlans(owner, SUCCESS);
    const before = Object.fromEntries(e.repo(owner).find("plans").map((p) => [p.key, p.stripe.priceId]));
    e.savePlanDraft(owner, "growth", { priceMinor: 449900 });
    await e.publishPlans(owner, SUCCESS);
    const after = Object.fromEntries(e.repo(owner).find("plans").map((p) => [p.key, p.stripe.priceId]));
    assert.notEqual(after.growth, before.growth);
    assert.equal(after.starter, before.starter);
  });

  test("reset to defaults is a draft until published", async () => {
    const { e, owner } = setup();
    e.savePlanDraft(owner, "starter", { priceMinor: 99900 });
    await e.publishPlans(owner, SUCCESS);
    e.resetPlans(owner);
    assert.equal(e.publicPlans()[0].priceMinor, 99900);
    await e.publishPlans(owner, SUCCESS);
    assert.equal(e.publicPlans()[0].priceMinor, 149900);
  });

  test("invalid prices are refused", async () => {
    const { e, owner } = setup();
    assert.equal(await err(() => e.savePlanDraft(owner, "starter", { priceMinor: 12.5 })), "validation_failed");
    assert.equal(await err(() => e.savePlanDraft(owner, "starter", { priceMinor: 0 })), "validation_failed");
  });
});

describe("checkout and subscriptions", () => {
  test("checkout → payment → active subscription, recorded once even if Stripe resends the event", async () => {
    const { e, owner } = setup();
    await e.publishPlans(owner, SUCCESS);
    const co = await e.startCheckout({ planKey: "growth", email: "buyer@example.com", successUrl: SUCCESS, cancelUrl: "https://intelsity.com/products/pulse7", source: "products-page" });
    assert.match(co.url, /checkout-sim/);
    assert.equal(e.checkoutStatus(co.sessionId).status, "checkout_started");
    const done = await e.simulateCheckout(co.sessionId, "buyer@example.com");
    assert.equal(done.status, "applied");
    assert.equal(e.checkoutStatus(co.sessionId).status, "active");
    const again = e.handleBillingEvent({ id: `evt_fixture_${co.sessionId}`, type: "checkout.session.completed", livemode: false, object: { id: co.sessionId } });
    assert.equal(again.status, "duplicate");
    const subs = (await e.billingOverview(owner)).subscriptions;
    assert.equal(subs.items.length, 1);
    assert.deepEqual(subs.monthlyRecurring, [{ currency: "AED", minor: 399900 }]);
  });

  test("subscription updates and cancellations from Stripe are applied", async () => {
    const { e, owner } = setup();
    await e.publishPlans(owner, SUCCESS);
    const co = await e.startCheckout({ planKey: "starter", email: null, successUrl: SUCCESS, cancelUrl: SUCCESS, source: "website" });
    const done = await e.simulateCheckout(co.sessionId, "a@b.co");
    const subId = done.subscription!.stripeSubscriptionId!;
    e.handleBillingEvent({ id: "evt_upd", type: "customer.subscription.updated", livemode: false, object: { id: subId, status: "past_due", current_period_end: 1800000000 } });
    assert.equal(e.checkoutStatus(co.sessionId).status, "past_due");
    e.handleBillingEvent({ id: "evt_del", type: "customer.subscription.deleted", livemode: false, object: { id: subId, status: "canceled" } });
    assert.equal(e.checkoutStatus(co.sessionId).status, "canceled");
    assert.equal((await e.billingOverview(owner)).subscriptions.monthlyRecurring.length, 0);
  });

  test("payment-link purchases are matched to their plan", async () => {
    const { e, owner } = setup();
    await e.publishPlans(owner, SUCCESS);
    const r = await e.simulateCheckout("plink_starter", "linkbuyer@example.com");
    assert.equal(r.subscription?.planKey, "starter");
    assert.equal(r.subscription?.source, "payment-link");
  });

  test("contact-only and unknown plans cannot be bought online; other tenants see nothing", async () => {
    const { e, owner, other } = setup();
    await e.publishPlans(owner, SUCCESS);
    assert.equal(await err(e.startCheckout({ planKey: "agency", successUrl: SUCCESS, cancelUrl: SUCCESS, source: "x" })), "validation_failed");
    assert.equal(await err(e.startCheckout({ planKey: "nope", successUrl: SUCCESS, cancelUrl: SUCCESS, source: "x" })), "not_found");
    assert.equal((await e.billingOverview(other)).plans.length, 0);
  });
});
