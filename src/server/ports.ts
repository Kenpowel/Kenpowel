// Server-side composition of the integration ports.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Deps } from "../core/deps.js";
import { Engine } from "../core/engine.js";
import { ProviderError } from "../core/errors.js";
import { capabilityFor } from "../core/providers/capabilities.js";
import {
  FixtureBilling, FixtureCalendar, FixtureCrm, FixtureLLM, FixtureSocialAdapter, FixtureSourceFeed, FixtureTTS, SvgPreviewRenderer,
} from "../core/providers/fixtures.js";
import type { Ports, SocialAdapter } from "../core/providers/ports.js";
import type { Store } from "../core/store.js";
import type { ConnectedAccount } from "../core/types.js";
import { InstagramAdapter } from "./adapters/instagram.js";
import { LinkedInAdapter } from "./adapters/linkedin.js";
import { PinterestAdapter } from "./adapters/pinterest.js";
import { TikTokAdapter } from "./adapters/tiktok.js";
import { XAdapter } from "./adapters/x.js";
import { YouTubeAdapter } from "./adapters/youtube.js";
import { config } from "./config.js";
import { decryptSecret } from "./crypto.js";
import { AnthropicLLM } from "./llm-anthropic.js";
import { log } from "./logger.js";
import { FfmpegRenderer, RemoteRenderer } from "./renderer-ffmpeg.js";
import { LocalStorage } from "./storage-local.js";
import { StripeBilling } from "./stripe.js";

class UnsupportedAdapter implements SocialAdapter {
  readonly platform = "fixture" as const;
  capabilities(a: ConnectedAccount) { return capabilityFor(a.platform); }
  private no(): never { throw new ProviderError("This platform's live adapter is not implemented yet; use manual handoff", false); }
  async publish() { return this.no(); }
  async findByIdempotencyKey() { return this.no(); }
  async reply() { return this.no(); }
  async metrics() { return this.no(); }
}

export async function serverPorts(store: Store): Promise<Ports> {
  const storage = new LocalStorage(join(config.mediaDir, ".."));
  const ffmpegOk = config.renderer === "ffmpeg" && (await FfmpegRenderer.available());
  let renderer: Ports["renderer"];
  if (config.remoteRenderUrl) renderer = new RemoteRenderer(config.remoteRenderUrl);
  else if (ffmpegOk) {
    const r = new FfmpegRenderer(storage, join(config.mediaDir, "..", "render-tmp"), config.fontPath);
    await r.detectVoice();
    renderer = r;
  } else renderer = new SvgPreviewRenderer(storage);
  const token = (a: ConnectedAccount) => {
    if (!a.tokenCiphertext) throw new ProviderError("Account has no stored credentials", false);
    return decryptSecret(a.tokenCiphertext);
  };
  const fixture = new FixtureSocialAdapter(store);
  const ig = new InstagramAdapter(token, (p) => (p.startsWith("http") ? p : `${config.publicUrl}${p}`));
  const readMedia = (url: string) => readFileSync(join(config.mediaDir, "..", url.replace(/^\//, "")));
  const yt = new YouTubeAdapter(token, readMedia);
  const live: Partial<Record<ConnectedAccount["platform"], SocialAdapter>> = {
    instagram: ig, youtube: yt, tiktok: new TikTokAdapter(token, readMedia), x: new XAdapter(token, readMedia),
    linkedin: new LinkedInAdapter(token, readMedia), pinterest: new PinterestAdapter(token, readMedia),
  };
  const unsupported = new UnsupportedAdapter();
  return {
    llm: config.useAnthropic ? new AnthropicLLM(config.anthropicModel) : new FixtureLLM(),
    tts: renderer instanceof FfmpegRenderer && renderer.voice
      ? { name: `flite ${renderer.voice} (synthetic Spokecast voice)`, synthesize: async (i) => ({ url: null, durationSec: Math.max(2, Math.round(i.text.split(/\s+/).length / 2.6)), license: "flite voices: free for commercial use (CMU license); swap for a brand voice" }) }
      : new FixtureTTS(),
    renderer,
    storage,
    sourceFeed: new FixtureSourceFeed(),
    social: (a) => (a.mode === "fixture" ? fixture : live[a.platform] ?? unsupported),
    calendar: new FixtureCalendar(store),
    billing: config.stripeSecretKey ? new StripeBilling(config.stripeSecretKey, config.stripeWebhookSecret) : new FixtureBilling(),
    crm: new FixtureCrm(),
    webhookSecret: () => config.fixtureWebhookSecret,
    clock: { now: () => Date.now() },
  };
}

export async function serverEngine(store: Store): Promise<Engine> {
  const deps: Deps = { store, ports: await serverPorts(store), log };
  return new Engine(deps, { allowLive: config.allowLive });
}
