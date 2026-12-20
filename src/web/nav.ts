import type { IconName } from "./ui.js";

export interface NavItem { id: string; label: string; icon: IconName; tile: string; mobileMain?: boolean }

// Each item gets its own colourful 3D tile gradient.
export const NAV: NavItem[] = [
  { id: "checklist", label: "Today", icon: "check", tile: "linear-gradient(145deg,#ffd27a,#ff8a3d)", mobileMain: true },
  { id: "overview", label: "Overview", icon: "home", tile: "linear-gradient(145deg,#8fb1ff,#4a5cff)", mobileMain: true },
  { id: "campaigns", label: "Campaigns", icon: "megaphone", tile: "linear-gradient(145deg,#ff9ac2,#e5397a)" },
  { id: "research", label: "Research", icon: "search", tile: "linear-gradient(145deg,#9ad8ff,#3a8de0)" },
  { id: "studio", label: "Studio", icon: "film", tile: "linear-gradient(145deg,#d3a8ff,#8a4dff)" },
  { id: "calendar", label: "Calendar", icon: "calendar", tile: "linear-gradient(145deg,#ffcf8a,#f08a24)" },
  { id: "approvals", label: "Approvals", icon: "check", tile: "linear-gradient(145deg,#8ff0c8,#18b58a)", mobileMain: true },
  { id: "inbox", label: "Inbox", icon: "inbox", tile: "linear-gradient(145deg,#7ff3e6,#1fb3b0)", mobileMain: true },
  { id: "analytics", label: "Analytics", icon: "chart", tile: "linear-gradient(145deg,#a9c8ff,#5b7cff)" },
  { id: "crm", label: "CRM", icon: "users", tile: "linear-gradient(145deg,#ffe28a,#e0a820)" },
  { id: "plans", label: "Plans & Pricing", icon: "coins", tile: "linear-gradient(145deg,#b5f58a,#3fae2a)" },
  { id: "integrations", label: "Integrations", icon: "plug", tile: "linear-gradient(145deg,#c9cfe0,#7a83a3)" },
  { id: "jobs", label: "Operations", icon: "queue", tile: "linear-gradient(145deg,#ffa8a8,#e24a4a)" },
  { id: "customer", label: "Customer view", icon: "phone", tile: "linear-gradient(145deg,#ffb3e6,#d14fb0)" },
  { id: "assets", label: "Publishing kit", icon: "rocket", tile: "linear-gradient(145deg,#ffc09a,#ff6a4a)" },
  { id: "demo", label: "Demo", icon: "play", tile: "linear-gradient(145deg,#9ff,#2ab3ff)" },
  { id: "screens", label: "Screen library", icon: "queue", tile: "linear-gradient(145deg,#e0d4ff,#9a84e8)" },
  { id: "settings", label: "Settings", icon: "gear", tile: "linear-gradient(145deg,#d9dde8,#8b93ad)" },
];
