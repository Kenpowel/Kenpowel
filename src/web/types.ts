import type { Engine } from "../core/engine.js";

type R<K extends keyof Engine> = Engine[K] extends (...a: never[]) => infer T ? Awaited<T> : never;

export type Me = R<"me">;
export type OverviewData = R<"overview">;
export type CampaignList = R<"listCampaigns">;
export type CampaignDetail = R<"campaignDetail">;
export type ApprovalsData = R<"approvals">;
export type CalendarData = R<"calendar">;
export type ResearchData = R<"research">;
export type JobsData = R<"jobs">;
export type InboxData = R<"inbox">;
export type CrmData = R<"crm">;
export type AnalyticsData = R<"analytics">;
export type IntegrationsData = R<"integrations">;
export type DemoData = R<"demoStatus">;
export type ReplayData = R<"replayDemo">;
export type Brands = R<"brands">;
export type SettingsData = R<"settings">;
export type KitData = R<"assetKit">;
export type * from "../core/types.js";
