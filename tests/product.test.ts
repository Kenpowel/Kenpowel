// Settings, brand rules and the ready-to-publish kit.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AppError } from "../src/core/errors.js";
import { createEngine } from "../src/core/runtime.js";
import { SEED, seed } from "../src/core/seed.js";

function setup() {
  const e = createEngine({ quiet: true });
  seed(e.store);
  return { e, owner: e.ctxForUser(SEED.users.owner), op: e.ctxForUser(SEED.users.operator), reviewer: e.ctxForUser(SEED.users.reviewer), other: e.ctxForUser(SEED.users.other) };
}

const code = (fn: () => unknown) => {
  try { fn(); } catch (err) { return err instanceof AppError ? err.code : String(err); }
  return "no error";
};

describe("settings", () => {
  test("settings show the workspace, people, accounts and services without leaking tokens", () => {
    const { e, op } = setup();
    const s = e.settings(op);
    assert.equal(s.workspace.id, SEED.workspaceId);
    assert.equal(s.people.length, 5);
    assert.ok(s.accounts.every((a) => !("tokenCiphertext" in a)));
    assert.equal(s.accounts.filter((a) => a.demo).length, 6);
    assert.equal(s.me.canAdmin, false);
  });

  test("only owners change workspace defaults; finance approver must be a member", () => {
    const { e, owner, op } = setup();
    assert.equal(code(() => e.updateWorkspace(op, { defaultMode: "automated" })), "forbidden");
    assert.equal(e.updateWorkspace(owner, { defaultMode: "manual" }).defaultMode, "manual");
    assert.equal(code(() => e.updateWorkspace(owner, { financeApproverUserId: SEED.users.other })), "validation_failed");
    assert.equal(e.updateWorkspace(owner, { financeApproverUserId: SEED.users.operator }).financeApproverUserId, SEED.users.operator);
  });

  test("brand rule changes apply to the next content package; other tenants cannot edit", async () => {
    const { e, op, reviewer, other } = setup();
    assert.equal(code(() => e.updateBrand(reviewer, SEED.brandId, { bannedPhrases: ["x"] })), "forbidden");
    assert.equal(code(() => e.updateBrand(other, SEED.brandId, { bannedPhrases: ["x"] })), "not_found");
    e.updateBrand(op, SEED.brandId, { bannedPhrases: ["walkthrough"] });
    const c = e.createCampaign(op, { brandId: SEED.brandId, name: "Rules test", objective: "Keyword DEMO", offer: "Free walkthrough", audience: "SMEs", markets: ["Dubai"], languages: ["en"], channels: [SEED.igDemo], autoStart: true });
    await e.drain(8000, ["pipeline"]);
    const cv = e.repo(op).find("content_versions", { campaignId: c.id })[0];
    const banned = cv.checks.find((k) => k.kind === "banned_phrase")!;
    assert.equal(banned.status, "fail", "the new banned phrase is caught");
  });
});

describe("publishing kit", () => {
  test("kit gives each platform its exact caption within limits, plus the Spokecast script", async () => {
    const { e, op } = setup();
    const { campaign } = e.runDemo(op, {});
    await e.drain(20_000);
    const kit = e.assetKit(op, campaign.id);
    assert.equal(kit.items.length, 6);
    for (const it of kit.items) assert.ok(it.length <= it.maxLength, `${it.platform} ${it.length}/${it.maxLength}`);
    const x = kit.items.find((i) => i.platform === "x")!;
    assert.ok(x.length <= 280);
    const pin = kit.items.find((i) => i.platform === "pinterest")!;
    assert.ok(!pin.text.includes("https://") && pin.link.includes("utm_campaign="));
    assert.ok(kit.spokecast && kit.spokecast.lines.length >= 3);
    assert.equal(kit.spokecast.lines[0].start, 0);
    assert.equal(kit.spokecast.totalSec, kit.content!.script.reduce((n, s) => n + s.durationSec, 0));
    assert.ok(kit.items.every((i) => i.publication?.status === "published"));
  });

  test("customer comments are found by handle in the inbox", async () => {
    const { e, op } = setup();
    const { campaign } = e.runDemo(op, {});
    await e.drain(20_000);
    const xPost = e.repo(op).one("publications", { campaignId: campaign.id, platform: "x" })!;
    e.simulateInbound(op, { accountId: SEED.xDemo, publicationId: xPost.id, kind: "comment", handle: "customer.abcd", text: "DEMO" });
    await e.drain(5000, ["engagement"]);
    const r = e.inbox(op, { handle: "customer.abcd" });
    assert.equal(r.total, 1);
    assert.equal(r.items[0].conversation.intent, "demo_request");
    assert.ok(r.items[0].messages.some((m) => m.direction === "outbound" && m.status === "sent"), "automated demo replies on X");
  });
});
