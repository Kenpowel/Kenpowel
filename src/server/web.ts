// Web process: serves the dashboard, the REST API and provider webhooks.
// Workers and the scheduler run as separate processes (see worker.ts, scheduler.ts).
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "../core/errors.js";
import { signWebhook } from "../core/engagement.js";
import type { Engine } from "../core/engine.js";
import { dispatch } from "../core/routes.js";
import { seed } from "../core/seed.js";
import { sha256Hex, uid } from "../core/util.js";
import { normalizeInstagramWebhook, verifyMetaSignature } from "./adapters/instagram.js";
import { config, DATA_DIR } from "./config.js";
import { signSession, verifySession } from "./crypto.js";
import { log } from "./logger.js";
import { serverEngine } from "./ports.js";
import { SqliteStore } from "./sqlite-store.js";
import { StripeBilling } from "./stripe.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const WEB_DIR = resolve(here, "../web");
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png", ".mp4": "video/mp4", ".srt": "text/plain; charset=utf-8", ".json": "application/json", ".ico": "image/x-icon" };
const MAX_BODY = 1_000_000;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new AppError("validation_failed", "Request body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const data = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(data);
}

function cookies(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries((req.headers.cookie ?? "").split(";").map((c) => c.trim().split("=").map(decodeURIComponent)).filter((p) => p.length === 2)) as Record<string, string>;
}

function serveFile(req: IncomingMessage, res: ServerResponse, path: string, cache = "no-cache") {
  if (!existsSync(path) || !statSync(path).isFile()) return send(res, 404, { error: { code: "not_found", message: "File not found" } });
  const size = statSync(path).size;
  const type = MIME[extname(path)] ?? "application/octet-stream";
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "content-length": end - start + 1, "cache-control": cache });
    return createReadStream(path, { start, end }).pipe(res);
  }
  res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes", "cache-control": cache });
  createReadStream(path).pipe(res);
}

export function createHandler(engine: Engine) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://local");
    const path = url.pathname;
    const traceId = uid("trc");
    res.setHeader("x-trace-id", traceId);
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "same-origin");
    const origin = req.headers.origin as string | undefined;
    if (origin && path.startsWith("/api/public/") && (config.publicOrigins.includes(origin) || config.publicOrigins.includes("*"))) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "Origin");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    }
    if (req.method === "OPTIONS") return send(res, 204, "");
    try {
      if (path === "/healthz") return send(res, 200, { ok: true, store: engine.store.kind, llm: engine.deps.ports.llm.name, renderer: engine.deps.ports.renderer.name });

      // ---------------------------------------------------------------- webhooks (no session; signature-verified)
      if (path === "/webhooks/instagram" && req.method === "GET") {
        const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === (process.env.META_VERIFY_TOKEN ?? "");
        return ok ? send(res, 200, url.searchParams.get("hub.challenge") ?? "") : send(res, 403, "forbidden");
      }
      if (path === "/webhooks/instagram" && req.method === "POST") {
        const raw = await readBody(req);
        if (!verifyMetaSignature(config.metaAppSecret, raw, req.headers["x-hub-signature-256"] as string | null)) throw new AppError("invalid_signature", "Invalid Meta signature");
        const results = normalizeInstagramWebhook(raw, sha256Hex(raw)).map((n) => {
          const body = JSON.stringify(n);
          return engine.ingestWebhook("instagram", body, signWebhook(engine.deps.ports.webhookSecret("instagram"), body));
        });
        return send(res, 200, { results });
      }
      const wh = path.match(/^\/webhooks\/(instagram|youtube|fixture)\/normalized$/);
      if (wh && req.method === "POST") {
        const raw = await readBody(req);
        const provider = wh[1] === "fixture" ? (JSON.parse(raw).platform as string) : wh[1];
        return send(res, 200, engine.ingestWebhook(provider, raw, (req.headers["x-pulse7-signature"] as string) ?? null));
      }

      if (path === "/webhooks/stripe" && req.method === "POST") {
        const raw = await readBody(req);
        const billing = engine.deps.ports.billing;
        if (!(billing instanceof StripeBilling)) throw new AppError("unsupported_capability", "Stripe is not configured on this server");
        let ev;
        try {
          ev = billing.parseWebhook(raw, (req.headers["stripe-signature"] as string) ?? null);
        } catch (e) {
          throw new AppError("invalid_signature", e instanceof Error ? e.message : "Invalid Stripe signature");
        }
        return send(res, 200, engine.handleBillingEvent(ev));
      }

      // ---------------------------------------------------------------- public pricing and checkout (no session)
      if (path.startsWith("/api/public/")) {
        const raw = req.method === "GET" ? "" : await readBody(req);
        let body: unknown;
        try { body = raw ? JSON.parse(raw) : undefined; } catch { throw new AppError("validation_failed", "Body must be JSON"); }
        const ctx = engine.ctxForUser(engine.store.find("user_roles", { workspaceId: engine.publicWorkspaceId, role: "owner" })[0]!.userId, traceId);
        return send(res, 200, await dispatch(engine, req.method ?? "GET", path, Object.fromEntries(url.searchParams), body, ctx));
      }

      // ---------------------------------------------------------------- session
      if (path === "/api/login-options" && req.method === "GET") {
        if (!config.devLogin) throw new AppError("forbidden", "Dev login disabled; use Intelsity SSO");
        return send(res, 200, engine.loginOptions());
      }
      if (path === "/api/login" && req.method === "POST") {
        if (!config.devLogin) throw new AppError("forbidden", "Dev login disabled; use Intelsity SSO");
        const { userId } = JSON.parse((await readBody(req)) || "{}") as { userId?: string };
        engine.ctxForUser(userId ?? "");
        return send(res, 200, { ok: true }, { "set-cookie": `sid=${signSession(userId!)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800` });
      }
      if (path === "/api/logout" && req.method === "POST") return send(res, 200, { ok: true }, { "set-cookie": "sid=; Path=/; Max-Age=0" });

      if (path.startsWith("/api/")) {
        const userId = verifySession(cookies(req).sid);
        if (!userId) throw new AppError("unauthenticated", "Sign in first");
        const ctx = engine.ctxForUser(userId, traceId);
        const raw = req.method === "GET" ? "" : await readBody(req);
        let body: unknown = undefined;
        try {
          body = raw ? JSON.parse(raw) : undefined;
        } catch {
          throw new AppError("validation_failed", "Body must be JSON");
        }
        const result = await dispatch(engine, req.method ?? "GET", path, Object.fromEntries(url.searchParams), body, ctx);
        return send(res, 200, result ?? { ok: true });
      }

      // ---------------------------------------------------------------- media + app
      if (path.startsWith("/media/")) {
        const p = normalize(join(DATA_DIR, decodeURIComponent(path)));
        if (!p.startsWith(join(DATA_DIR, "media"))) return send(res, 403, "forbidden");
        return serveFile(req, res, p, "public, max-age=3600");
      }
      const asset = normalize(join(WEB_DIR, path === "/" ? "index.html" : path));
      if (asset.startsWith(WEB_DIR) && existsSync(asset) && statSync(asset).isFile()) return serveFile(req, res, asset);
      return serveFile(req, res, join(WEB_DIR, "index.html"));
    } catch (e) {
      if (e instanceof AppError) {
        if (e.status >= 500) log("request.error", { path, code: e.code, traceId });
        return send(res, e.status, { ...e.toJSON(), traceId });
      }
      log("request.crash", { path, traceId, error: e instanceof Error ? e.message : String(e) });
      return send(res, 500, { error: { code: "internal", message: "Unexpected error" }, traceId });
    }
  };
}

export async function startWeb() {
  const store = new SqliteStore(config.dbPath);
  store.migrate();
  if (seed(store)) log("seed.applied", { workspace: "ws_intelsity_demo" });
  const engine = await serverEngine(store);
  const server = createServer(createHandler(engine));
  server.listen(config.port, config.host, () => log("web.listening", { url: config.publicUrl, llm: engine.deps.ports.llm.name, renderer: engine.deps.ports.renderer.name }));
  if (config.embeddedWorker) {
    const loop = async () => {
      engine.schedulerTick();
      const j = await engine.processOne().catch((e) => (log("worker.crash", { error: String(e) }), null));
      setTimeout(loop, j ? 10 : 400);
    };
    loop();
  }
  return server;
}

if (process.argv[1] && /[\\/]web\.js$/.test(process.argv[1])) {
  if (!existsSync(join(WEB_DIR, "index.html"))) log("web.warning", { message: "dist/web missing; run npm run build" });
  void readFileSync;
  startWeb();
}
