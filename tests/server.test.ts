// SQLite store parity and an HTTP end-to-end run (real web handler, real DB file, signed webhooks).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "pulse7-test-"));
process.env.PULSE7_DATA_DIR = dir;
process.env.PULSE7_RENDERER = "svg";
process.env.PULSE7_LLM = "fixture";

const { SqliteStore } = await import("../src/server/sqlite-store.js");
const { UniqueViolation } = await import("../src/core/store.js");
const { seed, SEED } = await import("../src/core/seed.js");
const { serverEngine } = await import("../src/server/ports.js");
const { createHandler } = await import("../src/server/web.js");
const { encryptSecret, decryptSecret } = await import("../src/server/crypto.js");
const { redact } = await import("../src/core/util.js");

describe("sqlite store", () => {
  test("enforces the same unique constraints and rolls back transactions", () => {
    const s = new SqliteStore(join(dir, "unit.db"));
    s.migrate();
    assert.deepEqual(s.migrate(), [], "migrations are idempotent");
    seed(s);
    const now = new Date().toISOString();
    const lead = { id: "l1", workspaceId: SEED.workspaceId, createdAt: now, updatedAt: now, brandId: SEED.brandId, identityKey: "instagram:1", name: "a", handle: "a", platform: "instagram" as const, email: null, emailVerified: false, phone: null, consent: null, score: 1, stage: "new" as const, sourceCampaignId: null, sourcePublicationId: null, touches: 1, demo: false };
    s.insert("leads", lead);
    assert.throws(() => s.insert("leads", { ...lead, id: "l2" }), (e: unknown) => e instanceof UniqueViolation && e.fields.includes("identityKey"));
    assert.throws(() => s.tx(() => { s.update("leads", "l1", { score: 99 }); throw new Error("boom"); }));
    assert.equal(s.get("leads", "l1")!.score, 1);
    assert.equal(s.find("leads", { emailVerified: false }).length, 1, "boolean filters");
    assert.equal(s.count("connected_accounts", { workspaceId: SEED.workspaceId, demo: true }), 6, "one demo account per platform");
    s.close();
  });

  test("connector tokens are encrypted at rest and logs are redacted", () => {
    const c = encryptSecret("EAAB-secret-token");
    assert.ok(!c.includes("EAAB"));
    assert.equal(decryptSecret(c), "EAAB-secret-token");
    assert.deepEqual(redact({ access_token: "x", note: "mail me at a@b.com" }), { access_token: "[redacted]", note: "mail me at [email]" });
  });
});

describe("http end to end", () => {
  let base = "";
  let cookie = "";
  let close: () => void = () => {};
  let engine: Awaited<ReturnType<typeof serverEngine>>;
  before(async () => {
    const store = new SqliteStore(join(dir, "http.db"));
    store.migrate();
    seed(store);
    engine = await serverEngine(store);
    const server = createServer(createHandler(engine));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  after(() => {
    close();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error?: { code: string } } };
  };

  test("unauthenticated API calls are refused", async () => {
    const r = await call("GET", "/api/overview");
    assert.equal(r.status, 401);
    assert.equal(r.body.error?.code, "unauthenticated");
  });

  test("full demo over HTTP with SQLite", async () => {
    const res = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: SEED.users.operator }) });
    cookie = res.headers.get("set-cookie")!.split(";")[0];
    const run = await call("POST", "/api/demo/run", {});
    assert.equal(run.status, 200);
    await engine.drain(20_000);
    const st = await call("GET", "/api/demo");
    const steps = st.body.steps as { done: boolean; label: string }[];
    for (const s of steps) assert.ok(s.done, s.label);
    const bad = await call("POST", "/api/campaigns", { name: "x" });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error?.code, "validation_failed");
    const missing = await call("GET", "/api/campaigns/nope");
    assert.equal(missing.status, 404);
  });

  test("webhook endpoint verifies signatures and deduplicates deliveries", async () => {
    const { signWebhook, simulateInboundPayload } = await import("../src/core/engagement.js");
    const acc = engine.store.get("connected_accounts", SEED.igDemo)!;
    const body = JSON.stringify(simulateInboundPayload(acc, null, "dm", "dm.user", "DEMO", "http-dlv-1"));
    const post = (sig: string) => fetch(base + "/webhooks/fixture/normalized", { method: "POST", headers: { "x-pulse7-signature": sig }, body }).then(async (r) => ({ status: r.status, body: (await r.json()) as { status?: string } }));
    assert.equal((await post("sha256=bad")).status, 401);
    const sig = signWebhook(engine.deps.ports.webhookSecret("instagram"), body);
    assert.equal((await post(sig)).body.status, "accepted");
    assert.equal((await post(sig)).body.status, "duplicate");
  });

  test("another tenant cannot read this workspace over HTTP", async () => {
    const res = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: SEED.users.other }) });
    const otherCookie = res.headers.get("set-cookie")!.split(";")[0];
    const list = await fetch(base + "/api/campaigns", { headers: { cookie: otherCookie } }).then((r) => r.json() as Promise<{ total: number }>);
    assert.equal(list.total, 0);
    const detail = await fetch(base + "/api/campaigns/camp_sample", { headers: { cookie: otherCookie } });
    assert.equal(detail.status, 404);
  });
});
