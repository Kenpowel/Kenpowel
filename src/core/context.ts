import { AppError } from "./errors.js";
import type { FindOptions, Store } from "./store.js";
import type { AuditEvent, Role, TableMap, TableName } from "./types.js";
import { isoNow, uid } from "./util.js";

export interface Ctx {
  workspaceId: string;
  userId: string; // "system:<component>" for workers
  userName: string;
  role: Role;
  brandIds: string[] | null;
  traceId: string;
}

export type Permission =
  | "read"
  | "campaign.write"
  | "campaign.run"
  | "artifact.edit"
  | "approval.decide"
  | "publish"
  | "inbox.reply"
  | "crm.write"
  | "integrations.write"
  | "experiment.decide"
  | "billing.request"
  | "billing.approve"
  | "workspace.admin";

const ROLE_PERMS: Record<Role, Permission[] | "*"> = {
  owner: "*",
  operator: ["read", "campaign.write", "campaign.run", "artifact.edit", "approval.decide", "publish", "inbox.reply", "crm.write", "integrations.write", "experiment.decide", "billing.request"],
  reviewer: ["read", "artifact.edit", "approval.decide"],
  community_manager: ["read", "inbox.reply", "crm.write"],
  analyst: ["read", "experiment.decide"],
};

export function can(role: Role, p: Permission): boolean {
  const perms = ROLE_PERMS[role];
  return perms === "*" || perms.includes(p);
}

export function require(ctx: Ctx, p: Permission): void {
  if (!can(ctx.role, p)) throw new AppError("forbidden", `Role ${ctx.role} cannot ${p}`, { permission: p });
}

export function systemCtx(workspaceId: string, component: string, traceId?: string): Ctx {
  return { workspaceId, userId: `system:${component}`, userName: `${component} agent`, role: "owner", brandIds: null, traceId: traceId ?? uid("trc") };
}

/**
 * Tenant-scoped repository. Every read and write is constrained to
 * ctx.workspaceId (and to the caller's brand grants where the row has a
 * brandId). Rows from another tenant behave as if they do not exist.
 */
export class Repo {
  constructor(readonly store: Store, readonly ctx: Ctx) {}

  private visible(row: Record<string, unknown> | null): boolean {
    if (!row) return false;
    if (row.workspaceId !== this.ctx.workspaceId) return false;
    const b = row.brandId as string | undefined;
    if (b && this.ctx.brandIds && !this.ctx.brandIds.includes(b)) return false;
    return true;
  }

  get<T extends TableName>(t: T, id: string): TableMap[T] {
    const r = this.store.get(t, id);
    if (!this.visible(r as Record<string, unknown> | null)) throw new AppError("not_found", `${t.replace(/_/g, " ")} not found`, { id });
    return r!;
  }

  maybe<T extends TableName>(t: T, id: string | null | undefined): TableMap[T] | null {
    if (!id) return null;
    const r = this.store.get(t, id);
    return this.visible(r as Record<string, unknown> | null) ? r : null;
  }

  find<T extends TableName>(t: T, where: Partial<TableMap[T]> = {}, opts?: FindOptions<TableMap[T]>): TableMap[T][] {
    const rows = this.store.find(t, { ...where, workspaceId: this.ctx.workspaceId } as Partial<TableMap[T]>, this.ctx.brandIds ? undefined : opts);
    if (!this.ctx.brandIds) return rows;
    const filtered = rows.filter((r) => this.visible(r as unknown as Record<string, unknown>));
    const off = opts?.offset ?? 0;
    return opts?.limit !== undefined ? filtered.slice(off, off + opts.limit) : filtered;
  }

  one<T extends TableName>(t: T, where: Partial<TableMap[T]>): TableMap[T] | null {
    return this.find(t, where)[0] ?? null;
  }

  count<T extends TableName>(t: T, where: Partial<TableMap[T]> = {}): number {
    if (!this.ctx.brandIds) return this.store.count(t, { ...where, workspaceId: this.ctx.workspaceId } as Partial<TableMap[T]>);
    return this.find(t, where).length;
  }

  insert<T extends TableName>(t: T, row: Omit<TableMap[T], "workspaceId" | "createdAt" | "updatedAt" | "id"> & { id?: string }): TableMap[T] {
    const now = isoNow();
    const full = { id: row.id ?? uid(t.slice(0, 4)), createdAt: now, updatedAt: now, traceId: this.ctx.traceId, ...row, workspaceId: this.ctx.workspaceId } as unknown as TableMap[T];
    const b = (full as unknown as Record<string, unknown>).brandId as string | undefined;
    if (b && this.ctx.brandIds && !this.ctx.brandIds.includes(b)) throw new AppError("forbidden", "No access to this brand");
    return this.store.insert(t, full);
  }

  update<T extends TableName>(t: T, id: string, patch: Partial<TableMap[T]>): TableMap[T] {
    this.get(t, id); // tenant check
    const { workspaceId: _w, id: _i, ...rest } = patch as Record<string, unknown>;
    return this.store.update(t, id, { ...rest, updatedAt: isoNow() } as Partial<TableMap[T]>);
  }

  audit(action: string, entity: string, entityId: string, data: Record<string, unknown> = {}, campaignId: string | null = null, demo = false): AuditEvent {
    return this.insert("audit_events", { actor: this.ctx.userName, action, entity, entityId, campaignId, data, demo });
  }

  tx<R>(fn: () => R): R {
    return this.store.tx(fn);
  }
}
