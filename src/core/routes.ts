// REST route table shared by the Node HTTP server and the in-browser demo
// transport, so both expose exactly the same operations, validation and errors.
import type { Ctx } from "./context.js";
import type { Engine } from "./engine.js";
import { AppError } from "./errors.js";
import {
  AccountUpdateInput, AixoInput, BookInput, CampaignUpdateInput, DecideApprovalInput, DemoInput, EditContentInput, ExperimentDecisionInput,
  LeadUpdateInput, ReplyDecisionInput, RerunStageInput, SimulateInboundInput, parseOrThrow, WorkspaceUpdateInput, BrandUpdateInput, PlanDraftInput, CheckoutInput, PublishPlansInput, SimulateCheckoutInput,
} from "./schemas.js";

export interface RouteRequest {
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  ctx: Ctx;
}

interface Route {
  method: "GET" | "POST" | "PATCH";
  path: string;
  summary: string;
  body?: string;
  handler: (e: Engine, r: RouteRequest) => unknown | Promise<unknown>;
}

const q = (r: RouteRequest, k: string) => r.query[k] || undefined;
const page = (r: RouteRequest) => (r.query.page ? Number(r.query.page) : undefined);

export const ROUTES: Route[] = [
  { method: "GET", path: "/api/me", summary: "Current user, role and workspace", handler: (e, r) => e.me(r.ctx) },
  { method: "GET", path: "/api/overview", summary: "Agents, KPIs, recent activity", handler: (e, r) => e.overview(r.ctx, { brandId: q(r, "brandId") }) },
  { method: "GET", path: "/api/brands", summary: "Brands in the workspace", handler: (e, r) => e.brands(r.ctx) },
  { method: "GET", path: "/api/campaigns", summary: "List campaigns (filters: brandId, state, platform, q, from, to, page)", handler: (e, r) => e.listCampaigns(r.ctx, { brandId: q(r, "brandId"), state: q(r, "state"), q: q(r, "q"), platform: q(r, "platform"), from: q(r, "from"), to: q(r, "to"), page: page(r) }) },
  { method: "POST", path: "/api/campaigns", summary: "Create a campaign", body: "CreateCampaignInput", handler: (e, r) => e.createCampaign(r.ctx, r.body) },
  { method: "GET", path: "/api/campaigns/:id", summary: "Campaign workflow detail with artifacts and event history", handler: (e, r) => e.campaignDetail(r.ctx, r.params.id) },
  { method: "PATCH", path: "/api/campaigns/:id", summary: "Pause, resume, archive or change mode", body: "CampaignUpdateInput", handler: (e, r) => e.updateCampaign(r.ctx, r.params.id, parseOrThrow(CampaignUpdateInput, r.body, "Campaign update")) },
  { method: "POST", path: "/api/campaigns/:id/run", summary: "Start the pipeline", handler: (e, r) => e.startCampaign(r.ctx, r.params.id) },
  { method: "POST", path: "/api/campaigns/:id/stages/:stage/rerun", summary: "Regenerate one stage (research, content, production)", body: "RerunStageInput", handler: (e, r) => e.rerunStage(r.ctx, r.params.id, r.params.stage, parseOrThrow(RerunStageInput, r.body ?? {}, "Rerun").feedback) },
  { method: "POST", path: "/api/campaigns/:id/cancel", summary: "Cancel unpublished jobs and scheduled posts", handler: (e, r) => e.cancelCampaign(r.ctx, r.params.id) },
  { method: "PATCH", path: "/api/content/:id", summary: "Edit a content version (creates a new version, invalidates approval)", body: "EditContentInput", handler: (e, r) => e.editContent(r.ctx, r.params.id, parseOrThrow(EditContentInput, r.body, "Content edit")) },
  { method: "GET", path: "/api/approvals", summary: "Approval inbox", handler: (e, r) => e.approvals(r.ctx, { status: q(r, "status"), page: page(r) }) },
  { method: "POST", path: "/api/approvals/:id/decision", summary: "Approve or reject an exact version", body: "DecideApprovalInput", handler: (e, r) => { const v = parseOrThrow(DecideApprovalInput, r.body, "Decision"); return e.decideApproval(r.ctx, r.params.id, v.decision, v.note); } },
  { method: "GET", path: "/api/calendar", summary: "Scheduled and published posts", handler: (e, r) => e.calendar(r.ctx, { from: q(r, "from"), to: q(r, "to"), brandId: q(r, "brandId"), platform: q(r, "platform") }) },
  { method: "POST", path: "/api/publications/:id/retry", summary: "Retry one failed destination", handler: (e, r) => e.retryPublication(r.ctx, r.params.id) },
  { method: "GET", path: "/api/research", summary: "Research briefs with sources", handler: (e, r) => e.research(r.ctx, { campaignId: q(r, "campaignId") }) },
  { method: "GET", path: "/api/jobs", summary: "Jobs and dead letters", handler: (e, r) => e.jobs(r.ctx, { status: q(r, "status"), campaignId: q(r, "campaignId"), page: page(r) }) },
  { method: "POST", path: "/api/jobs/:id/replay", summary: "Replay a failed or dead-lettered job", handler: (e, r) => e.replayJob(r.ctx, r.params.id) },
  { method: "POST", path: "/api/jobs/:id/cancel", summary: "Cancel a queued job", handler: (e, r) => e.cancelJob(r.ctx, r.params.id) },
  { method: "GET", path: "/api/inbox", summary: "Social inbox conversations", handler: (e, r) => e.inbox(r.ctx, { status: q(r, "status"), platform: q(r, "platform"), campaignId: q(r, "campaignId"), handle: q(r, "handle"), page: page(r) }) },
  { method: "POST", path: "/api/messages/:id/decision", summary: "Approve (optionally edit) or reject a drafted reply", body: "ReplyDecisionInput", handler: (e, r) => { const v = parseOrThrow(ReplyDecisionInput, r.body, "Reply decision"); return e.decideReply(r.ctx, r.params.id, v.decision, v.text); } },
  { method: "POST", path: "/api/inbox/simulate", summary: "Send a signed fixture webhook (demo accounts only)", body: "SimulateInboundInput", handler: (e, r) => e.simulateInbound(r.ctx, parseOrThrow(SimulateInboundInput, r.body, "Simulated inbound")) },
  { method: "GET", path: "/api/crm", summary: "Leads, opportunities, meetings, suppressions", handler: (e, r) => e.crm(r.ctx, { stage: q(r, "stage"), q: q(r, "q"), page: page(r) }) },
  { method: "PATCH", path: "/api/leads/:id", summary: "Update lead (verified email triggers dedupe, consent)", body: "LeadUpdateInput", handler: (e, r) => e.updateLead(r.ctx, r.params.id, parseOrThrow(LeadUpdateInput, r.body, "Lead update")) },
  { method: "GET", path: "/api/slots", summary: "Free booking slots", handler: (e, r) => e.suggestSlots(r.ctx) },
  { method: "POST", path: "/api/leads/:id/book", summary: "Book a meeting (idempotent, conflict-checked)", body: "BookInput", handler: (e, r) => { const v = parseOrThrow(BookInput, r.body, "Booking"); return e.bookMeeting(r.ctx, r.params.id, v.slotStart, v.durationMin); } },
  { method: "POST", path: "/api/leads/:id/follow-up", summary: "Draft a consent-aware follow-up", handler: (e, r) => e.draftFollowUp(r.ctx, r.params.id) },
  { method: "POST", path: "/api/opportunities/:id/payment-link", summary: "Request a payment link (finance-gated)", handler: (e, r) => e.requestPaymentLink(r.ctx, r.params.id) },
  { method: "POST", path: "/api/opportunities/:id/payment-link/approve", summary: "Finance approval: create the payment link", handler: (e, r) => e.approvePaymentLink(r.ctx, r.params.id) },
  { method: "GET", path: "/api/analytics", summary: "Campaign reports, weekly summary, experiments", handler: (e, r) => e.analytics(r.ctx, { brandId: q(r, "brandId"), campaignId: q(r, "campaignId") }) },
  { method: "POST", path: "/api/experiments/:id/decision", summary: "Accept or reject an experiment for the next run", body: "ExperimentDecisionInput", handler: (e, r) => e.decideExperiment(r.ctx, r.params.id, parseOrThrow(ExperimentDecisionInput, r.body, "Experiment decision").decision) },
  { method: "GET", path: "/api/integrations", summary: "Connected accounts and capability matrix", handler: (e, r) => e.integrations(r.ctx) },
  { method: "PATCH", path: "/api/accounts/:id", summary: "Pause, change mode, reconnect, inject fixture failures", body: "AccountUpdateInput", handler: (e, r) => e.updateAccount(r.ctx, r.params.id, parseOrThrow(AccountUpdateInput, r.body, "Account update")) },
  { method: "GET", path: "/api/settings", summary: "Your settings: workspace, people, brand rules, accounts, services", handler: (e, r) => e.settings(r.ctx) },
  { method: "PATCH", path: "/api/workspace", summary: "Update workspace defaults (owner)", body: "WorkspaceUpdateInput", handler: (e, r) => e.updateWorkspace(r.ctx, parseOrThrow(WorkspaceUpdateInput, r.body, "Workspace update")) },
  { method: "PATCH", path: "/api/brands/:id", summary: "Update brand voice, claims, banned phrases, reply topics, spend cap", body: "BrandUpdateInput", handler: (e, r) => e.updateBrand(r.ctx, r.params.id, parseOrThrow(BrandUpdateInput, r.body, "Brand update")) },
  { method: "GET", path: "/api/campaigns/:id/kit", summary: "Ready-to-publish asset kit per platform with Spokecast script", handler: (e, r) => e.assetKit(r.ctx, r.params.id) },
  { method: "GET", path: "/api/billing", summary: "Plans, Stripe connection and subscriptions (admin)", handler: (e, r) => e.billingOverview(r.ctx) },
  { method: "PATCH", path: "/api/billing/plans/:key", summary: "Save a plan draft (owner); not live until published", body: "PlanDraftInput", handler: (e, r) => e.savePlanDraft(r.ctx, r.params.key, parseOrThrow(PlanDraftInput, r.body, "Plan")) },
  { method: "POST", path: "/api/billing/publish", summary: "Save and publish pricing: sync to Stripe and update the website (owner)", body: "PublishPlansInput", handler: (e, r) => e.publishPlans(r.ctx, parseOrThrow(PublishPlansInput, r.body, "Publish").successUrl) },
  { method: "POST", path: "/api/billing/reset", summary: "Reset plans to defaults as a draft (owner)", handler: (e, r) => e.resetPlans(r.ctx) },
  { method: "GET", path: "/api/public/plans", summary: "Published plans for the website (no sign-in)", handler: (e) => e.publicPlans() },
  { method: "POST", path: "/api/public/checkout", summary: "Start a Stripe Checkout for a plan (no sign-in)", body: "CheckoutInput", handler: (e, r) => e.startCheckout(parseOrThrow(CheckoutInput, r.body, "Checkout")) },
  { method: "GET", path: "/api/public/checkout/:id", summary: "Checkout result for the thank-you page (no sign-in)", handler: (e, r) => e.checkoutStatus(r.params.id) },
  { method: "POST", path: "/api/public/checkout/:id/simulate", summary: "Demo only: complete a simulated checkout", body: "SimulateCheckoutInput", handler: (e, r) => e.simulateCheckout(r.params.id, parseOrThrow(SimulateCheckoutInput, r.body, "Simulated payment").email) },
  { method: "GET", path: "/api/audit", summary: "Audit log", handler: (e, r) => e.audit(r.ctx, { campaignId: q(r, "campaignId"), page: page(r) }) },
  { method: "GET", path: "/api/demo", summary: "Guided demo status", handler: (e, r) => e.demoStatus(r.ctx) },
  { method: "POST", path: "/api/demo/run", summary: "Run the end-to-end demo", body: "DemoInput", handler: (e, r) => e.runDemo(r.ctx, parseOrThrow(DemoInput, r.body ?? {}, "Demo")) },
  { method: "POST", path: "/api/demo/replay/:id", summary: "Re-trigger demo side effects to prove idempotency", handler: (e, r) => e.replayDemo(r.ctx, r.params.id) },
  { method: "POST", path: "/api/aixo", summary: "AIXO command: preview, then confirm", body: "AixoInput", handler: (e, r) => { const v = parseOrThrow(AixoInput, r.body, "AIXO command"); return e.aixo(r.ctx, v.text, v.confirm, v.plan); } },
  { method: "GET", path: "/api/openapi", summary: "This route list", handler: () => ROUTES.map(({ method, path, summary, body }) => ({ method, path, summary, body: body ?? null })) },
];

const compiled = ROUTES.map((r) => {
  const keys: string[] = [];
  const re = new RegExp("^" + r.path.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
  return { route: r, re, keys };
});

export function matchRoute(method: string, path: string): { route: Route; params: Record<string, string> } {
  let pathMatched = false;
  for (const c of compiled) {
    const m = path.match(c.re);
    if (!m) continue;
    pathMatched = true;
    if (c.route.method !== method) continue;
    const params: Record<string, string> = {};
    c.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    return { route: c.route, params };
  }
  throw new AppError(pathMatched ? "validation_failed" : "not_found", pathMatched ? `Method ${method} not allowed` : `No route ${method} ${path}`);
}

export async function dispatch(engine: Engine, method: string, path: string, query: Record<string, string>, body: unknown, ctx: Ctx) {
  const { route, params } = matchRoute(method, path);
  return route.handler(engine, { params, query, body, ctx });
}
