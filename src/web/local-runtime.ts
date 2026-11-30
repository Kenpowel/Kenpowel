// Browser demo runtime: the real Pulse7 engine, route table and fixture
// providers running in-page on an in-memory store (persisted to localStorage
// when available). Used by the hosted preview; nothing leaves the browser.
import { AppError } from "../core/errors.js";
import type { Engine } from "../core/engine.js";
import { dispatch } from "../core/routes.js";
import { createEngine } from "../core/runtime.js";
import { seed, SEED } from "../core/seed.js";
import { MemoryStore } from "../core/store.js";
import { ApiError, type Transport } from "./api.js";

const KEY = "pulse7-demo-state-v1";
const USER_KEY = "pulse7-demo-user";

function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function safeSet(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage unavailable: run in memory only */
  }
}

export function createBrowserTransport(): Transport & { engine: Engine; reset(): void } {
  const store = new MemoryStore();
  const saved = safeGet(KEY);
  if (saved) {
    try {
      store.restore(saved);
    } catch {
      safeSet(KEY, null);
    }
  }
  seed(store);
  const engine = createEngine({ store, quiet: true });
  let userId = safeGet(USER_KEY) ?? SEED.users.operator;
  const listeners = new Set<() => void>();
  let dirty = false;
  const persist = () => {
    if (!dirty) return;
    dirty = false;
    const snap = store.snapshot();
    if (snap.length < 4_500_000) safeSet(KEY, snap);
  };
  // In-page worker + scheduler loop.
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      engine.schedulerTick();
      let n = 0;
      while (n < 3) {
        const j = await engine.processOne();
        if (!j) break;
        n++;
      }
      if (n) {
        dirty = true;
        listeners.forEach((f) => f());
      }
    } finally {
      busy = false;
    }
  }, 350);
  setInterval(persist, 2000);
  return {
    mode: "browser",
    engine,
    async request(method, path, query, body) {
      try {
        const ctx = engine.ctxForUser(userId);
        const out = await dispatch(engine, method, path, Object.fromEntries(Object.entries(query ?? {}).filter(([, v]) => v !== undefined)) as Record<string, string>, body, ctx);
        if (method !== "GET") {
          dirty = true;
          listeners.forEach((f) => f());
        }
        return JSON.parse(JSON.stringify(out ?? { ok: true }));
      } catch (e) {
        if (e instanceof AppError) throw new ApiError(e.code, e.message, e.status, e.details ?? null);
        throw e;
      }
    },
    async loginOptions() {
      return engine.loginOptions();
    },
    async login(id) {
      engine.ctxForUser(id);
      userId = id;
      safeSet(USER_KEY, id);
    },
    async logout() {
      safeSet(USER_KEY, null);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    reset() {
      safeSet(KEY, null);
      location.reload();
    },
  };
}
