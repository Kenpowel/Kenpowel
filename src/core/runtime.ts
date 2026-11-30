import type { Deps } from "./deps.js";
import { Engine } from "./engine.js";
import type { EngineOptions } from "./engine.js";
import {
  FixtureBilling, FixtureCalendar, FixtureCrm, FixtureLLM, FixtureSocialAdapter, FixtureSourceFeed, FixtureTTS, InlineStorage, SvgPreviewRenderer,
} from "./providers/fixtures.js";
import type { Ports } from "./providers/ports.js";
import { MemoryStore } from "./store.js";
import type { Store } from "./store.js";
import { redact } from "./util.js";

export const FIXTURE_WEBHOOK_SECRET = "pulse7-fixture-webhook-secret";

export function fixturePorts(store: Store, overrides: Partial<Ports> = {}): Ports {
  const storage = overrides.storage ?? new InlineStorage();
  const social = new FixtureSocialAdapter(store);
  return {
    llm: new FixtureLLM(),
    tts: new FixtureTTS(),
    renderer: new SvgPreviewRenderer(storage),
    storage,
    sourceFeed: new FixtureSourceFeed(),
    social: () => social,
    calendar: new FixtureCalendar(store),
    billing: new FixtureBilling(),
    crm: new FixtureCrm(),
    webhookSecret: () => FIXTURE_WEBHOOK_SECRET,
    clock: { now: () => Date.now() },
    ...overrides,
  };
}

export function createEngine(opts: { store?: Store; ports?: Partial<Ports>; quiet?: boolean; engine?: EngineOptions } = {}): Engine {
  const store = opts.store ?? new MemoryStore();
  const deps: Deps = {
    store,
    ports: fixturePorts(store, opts.ports),
    log: (msg, data) => {
      if (!opts.quiet) console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...(redact(data ?? {}) as object) }));
    },
  };
  return new Engine(deps, opts.engine);
}
