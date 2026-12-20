import type { Store } from "./store.js";
import type { Brand, ConnectedAccount, Role } from "./types.js";
import { addMinutes, isoNow, slugify } from "./util.js";
import { seedPlans } from "./billing.js";
import { Repo, systemCtx } from "./context.js";

export const SEED = {
  workspaceId: "ws_intelsity_demo",
  otherWorkspaceId: "ws_northwind",
  brandId: "brand_dunedock",
  igDemo: "acct_ig_demo",
  ytDemo: "acct_yt_demo",
  igLive: "acct_ig_live",
  ytLive: "acct_yt_live",
  ttDemo: "acct_tt_demo",
  xDemo: "acct_x_demo",
  liDemo: "acct_li_demo",
  pinDemo: "acct_pin_demo",
  users: {
    owner: "usr_layla",
    operator: "usr_omar",
    reviewer: "usr_priya",
    community_manager: "usr_daniel",
    analyst: "usr_mei",
    other: "usr_sam",
  },
} as const;

const PEOPLE: { id: string; name: string; email: string; role: Role; ws: string }[] = [
  { id: SEED.users.owner, name: "Layla Haddad", email: "layla@intelsity-demo.example", role: "owner", ws: SEED.workspaceId },
  { id: SEED.users.operator, name: "Omar Farouk", email: "omar@intelsity-demo.example", role: "operator", ws: SEED.workspaceId },
  { id: SEED.users.reviewer, name: "Priya Nair", email: "priya@intelsity-demo.example", role: "reviewer", ws: SEED.workspaceId },
  { id: SEED.users.community_manager, name: "Daniel Okafor", email: "daniel@intelsity-demo.example", role: "community_manager", ws: SEED.workspaceId },
  { id: SEED.users.analyst, name: "Mei Chen", email: "mei@intelsity-demo.example", role: "analyst", ws: SEED.workspaceId },
  { id: SEED.users.other, name: "Sam Rivers", email: "sam@northwind.example", role: "owner", ws: SEED.otherWorkspaceId },
];

export function seed(store: Store, opts: { webhookBase?: string } = {}): boolean {
  if (store.get("workspaces", SEED.workspaceId)) {
    upgradeSeed(store);
    return false;
  }
  const now = isoNow();
  const base = (ws: string) => ({ workspaceId: ws, createdAt: now, updatedAt: now });
  store.tx(() => {
    store.insert("workspaces", { id: SEED.workspaceId, ...base(SEED.workspaceId), name: "Intelsity AI Office · Demo", timezone: "Asia/Dubai", defaultMode: "assisted", financeApproverUserId: SEED.users.owner });
    store.insert("workspaces", { id: SEED.otherWorkspaceId, ...base(SEED.otherWorkspaceId), name: "Northwind Retail", timezone: "Europe/London", defaultMode: "assisted", financeApproverUserId: null });
    for (const p of PEOPLE) {
      store.insert("users", { id: p.id, ...base(p.ws), name: p.name, email: p.email });
      store.insert("user_roles", { id: `role_${p.id}`, ...base(p.ws), userId: p.id, role: p.role, brandIds: null });
    }
    const brand: Brand = {
      id: SEED.brandId, ...base(SEED.workspaceId),
      name: "Dune & Dock Logistics",
      voice: "Confident, practical, no hype. Short sentences. Talks like an operations lead, not a marketer.",
      audience: "SME owners and operations managers in the UAE who ship 20-500 parcels a day",
      markets: ["Dubai", "Abu Dhabi"],
      languages: ["en", "ar"],
      allowedClaims: ["Same-day delivery across Dubai and Abu Dhabi for orders placed before 1pm", "Live tracking on every shipment", "Arabic and English support"],
      bannedPhrases: ["guaranteed", "cheapest in the UAE", "#1 courier"],
      approvedReplyTopics: ["demo_request", "purchase_intent", "praise", "question"],
      disclosures: ["Created with AI assistance and reviewed by the Dune & Dock team."],
      colors: { primary: "#F4B860", secondary: "#E2683C", ink: "#1A1424" },
      logoText: "Dune & Dock",
      landingUrl: "https://dune-dock.example.com/walkthrough",
      timezone: "Asia/Dubai",
      pendingExperimentIds: [],
      spendCapMinor: 5000,
      currency: "AED",
    };
    store.insert("brands", brand);
    store.insert("brands", { ...brand, id: "brand_northwind", ...base(SEED.otherWorkspaceId), name: "Northwind Retail", landingUrl: "https://northwind.example.com", markets: ["London"], languages: ["en"], currency: "GBP" });
    for (const a of SEED_ACCOUNTS()) store.insert("connected_accounts", { ...a, ...base(a.workspaceId) });
    // Operator's calendar: a few busy blocks over the next days (UTC).
    const day = new Date();
    day.setUTCHours(6, 0, 0, 0);
    for (let i = 1; i <= 5; i++) {
      const start = new Date(day.getTime() + i * 86400000).toISOString();
      store.insert("calendar_busy", { id: `busy_${i}`, ...base(SEED.workspaceId), ownerUserId: SEED.users.operator, start, end: addMinutes(start, 90), label: "Team stand-up and dispatch review" });
    }
    store.insert("campaigns", {
      id: "camp_sample", ...base(SEED.workspaceId), brandId: SEED.brandId, name: "Same-day delivery for Dubai SMEs", slug: "same-day-dubai-smes",
      objective: "Generate walkthrough requests from SME owners. Keyword DEMO.", offer: "Free 15-minute dispatch walkthrough", audience: brand.audience,
      markets: ["Dubai", "Abu Dhabi"], languages: ["en", "ar"], channels: LIVE_ACCOUNT_IDS, postingFrequency: "3 per week", budgetMinor: 250000, currency: "AED",
      goals: { leads: 40, meetings: 10 }, mode: "assisted", timezone: "Asia/Dubai", state: "draft", paused: false, demo: false, currentStep: null, spendMinor: 0, experimentIds: [], scheduleAt: null,
    });
  });
  void opts;
  upgradeSeed(store);
  return true;
}

type SeedAccount = Omit<ConnectedAccount, "createdAt" | "updatedAt">;
const acct = (id: string, platform: ConnectedAccount["platform"], handle: string, mode: ConnectedAccount["mode"], demo: boolean, config: Record<string, string> = {}, ws: string = SEED.workspaceId, brandId: string = SEED.brandId): SeedAccount => ({
  id, workspaceId: ws, brandId, platform, handle, externalId: `${mode}_${platform}_${slugify(handle)}`, mode, status: "connected", paused: false,
  tokenCiphertext: null, tokenExpiresAt: null, scopes: [], fixtureBehavior: "ok", demo, config,
});

/** Demo (fixture) accounts for every supported platform, in display order. */
export const DEMO_ACCOUNT_IDS = [SEED.igDemo, SEED.ytDemo, SEED.ttDemo, SEED.xDemo, SEED.liDemo, SEED.pinDemo];
export const LIVE_ACCOUNT_IDS = ["acct_ig_live", "acct_yt_live", "acct_tt_live", "acct_x_live", "acct_li_live", "acct_pin_live"];

function SEED_ACCOUNTS(): SeedAccount[] {
  return [
    acct(SEED.igDemo, "instagram", "dunedock.demo", "fixture", true),
    acct(SEED.ytDemo, "youtube", "Dune & Dock Demo", "fixture", true),
    acct(SEED.ttDemo, "tiktok", "dunedock.demo", "fixture", true),
    acct(SEED.xDemo, "x", "DuneDockDemo", "fixture", true),
    acct(SEED.liDemo, "linkedin", "Dune & Dock Logistics (demo)", "fixture", true),
    acct(SEED.pinDemo, "pinterest", "dunedockdemo", "fixture", true, { boardId: "demo-board" }),
    acct(SEED.igLive, "instagram", "dunedock", "dry_run", false),
    acct(SEED.ytLive, "youtube", "Dune & Dock", "dry_run", false),
    acct("acct_tt_live", "tiktok", "dunedock", "dry_run", false),
    acct("acct_x_live", "x", "DuneDock", "dry_run", false),
    acct("acct_li_live", "linkedin", "Dune & Dock Logistics", "dry_run", false, { organizationUrn: "" }),
    acct("acct_pin_live", "pinterest", "dunedock", "dry_run", false, { boardId: "" }),
    acct("acct_nw_ig", "instagram", "northwind.shop", "fixture", false, {}, SEED.otherWorkspaceId, "brand_northwind"),
  ];
}

/** Add accounts introduced after a workspace was first seeded (safe to run on every start). */
export function upgradeSeed(store: Store): number {
  if (!store.get("workspaces", SEED.workspaceId)) return 0;
  seedPlans(new Repo(store, systemCtx(SEED.workspaceId, "seed")));
  let n = 0;
  const now = isoNow();
  for (const a of SEED_ACCOUNTS()) {
    if (store.get("connected_accounts", a.id)) continue;
    store.insert("connected_accounts", { ...a, createdAt: now, updatedAt: now });
    n++;
  }
  return n;
}
