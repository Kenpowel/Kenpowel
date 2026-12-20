// Server configuration from environment. Secrets are read here and never sent to clients.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";

const env = process.env;
export const DATA_DIR = resolve(env.PULSE7_DATA_DIR ?? "data");
mkdirSync(DATA_DIR, { recursive: true });

function devSecret(name: string): string {
  const p = join(DATA_DIR, `.${name}`);
  if (existsSync(p)) return readFileSync(p, "utf8").trim();
  const v = randomBytes(32).toString("hex");
  writeFileSync(p, v, { mode: 0o600 });
  return v;
}

export const config = {
  port: Number(env.PORT ?? 3456),
  host: env.HOST ?? "0.0.0.0",
  publicUrl: env.PULSE7_PUBLIC_URL ?? `http://localhost:${env.PORT ?? 3456}`,
  dbPath: env.PULSE7_DB ?? join(DATA_DIR, "pulse7.db"),
  mediaDir: join(DATA_DIR, "media"),
  sessionSecret: env.PULSE7_SESSION_SECRET ?? devSecret("session-secret"),
  encryptionKey: env.PULSE7_ENCRYPTION_KEY ?? devSecret("encryption-key"),
  fixtureWebhookSecret: env.PULSE7_FIXTURE_WEBHOOK_SECRET ?? "pulse7-fixture-webhook-secret",
  metaAppSecret: env.META_APP_SECRET ?? "",
  anthropicModel: env.PULSE7_ANTHROPIC_MODEL ?? "claude-opus-5-5",
  useAnthropic: !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) && env.PULSE7_LLM !== "fixture",
  renderer: (env.PULSE7_RENDERER ?? "ffmpeg") as "ffmpeg" | "svg",
  remoteRenderUrl: env.PULSE7_REMOTE_RENDER_URL ?? "",
  fontPath: env.PULSE7_FONT ?? "",
  allowLive: env.PULSE7_ALLOW_LIVE === "1",
  devLogin: env.PULSE7_DEV_LOGIN !== "0",
  workerQueues: env.PULSE7_QUEUES ? env.PULSE7_QUEUES.split(",") : null,
  embeddedWorker: env.PULSE7_EMBEDDED_WORKER === "1",
  // Stripe: STRIPE_SECRET_KEY, or STRIPE_VIA_PROXY=1 where a network proxy injects the key.
  stripeSecretKey: env.STRIPE_SECRET_KEY || (env.STRIPE_VIA_PROXY === "1" ? "sk_test_injected_by_proxy" : ""),
  stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || null,
  // Origins allowed to call the public pricing/checkout API (the intelsity.com products page).
  publicOrigins: (env.PULSE7_PUBLIC_ORIGINS ?? "https://intelsity.com,https://www.intelsity.com,http://localhost:3456").split(",").map((s) => s.trim()).filter(Boolean),
};
