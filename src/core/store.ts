import { AppError } from "./errors.js";
import type { TableMap, TableName } from "./types.js";

export interface FindOptions<R> {
  orderBy?: keyof R & string;
  desc?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * Persistence port. Synchronous so a whole state transition plus its outbox
 * job insert can run inside one transaction (SQLite on the server, in-memory
 * in the browser demo and unit tests).
 */
export interface Store {
  readonly kind: "memory" | "sqlite";
  insert<T extends TableName>(table: T, row: TableMap[T]): TableMap[T];
  get<T extends TableName>(table: T, id: string): TableMap[T] | null;
  update<T extends TableName>(table: T, id: string, patch: Partial<TableMap[T]>): TableMap[T];
  find<T extends TableName>(table: T, where?: Partial<TableMap[T]>, opts?: FindOptions<TableMap[T]>): TableMap[T][];
  count<T extends TableName>(table: T, where?: Partial<TableMap[T]>): number;
  tx<R>(fn: () => R): R;
}

export class UniqueViolation extends AppError {
  constructor(readonly table: string, readonly fields: string[]) {
    super("duplicate", `Duplicate ${table} (${fields.join(", ")})`, { table, fields });
  }
}

/** Unique constraints. Enforced identically by MemoryStore and SQLite indexes. */
export const UNIQUE: { [T in TableName]?: (keyof TableMap[T] & string)[][] } = {
  users: [["email"]],
  user_roles: [["workspaceId", "userId"]],
  connected_accounts: [["workspaceId", "platform", "externalId"]],
  briefs: [["campaignId", "version"]],
  content_versions: [["campaignId", "version"]],
  publications: [["campaignId", "contentVersionId", "accountId"], ["workspaceId", "idempotencyKey"]],
  jobs: [["workspaceId", "idempotencyKey"]],
  conversations: [["workspaceId", "threadKey"]],
  messages: [["workspaceId", "provider", "externalId"]],
  leads: [["workspaceId", "identityKey"]],
  opportunities: [["workspaceId", "leadId", "campaignId"]],
  meetings: [["workspaceId", "idempotencyKey"], ["workspaceId", "slotKey"]],
  webhook_deliveries: [["provider", "deliveryId"]],
  suppressions: [["workspaceId", "identityKey"]],
  fixture_posts: [["accountId", "idempotencyKey"]],
  plans: [["workspaceId", "key"]],
  subscriptions: [["workspaceId", "checkoutSessionId"]],
};

/** Columns that get a plain (non-unique) index in SQL for common filters. */
export const INDEXED: { [T in TableName]?: string[] } = {
  jobs: ["status", "queue", "campaignId"],
  campaigns: ["brandId", "state"],
  publications: ["campaignId", "status"],
  agent_runs: ["campaignId"],
  audit_events: ["campaignId"],
  conversations: ["campaignId", "status"],
  messages: ["conversationId"],
  metric_snapshots: ["campaignId"],
  media_assets: ["contentVersionId"],
  approvals: ["campaignId"],
};

export const TABLES: TableName[] = [
  "workspaces", "users", "user_roles", "brands", "connected_accounts", "campaigns", "research_sources", "briefs",
  "content_versions", "media_assets", "approvals", "publications", "conversations", "messages", "leads", "opportunities",
  "meetings", "attribution_touches", "metric_snapshots", "experiments", "agent_runs", "jobs", "job_attempts", "audit_events",
  "webhook_deliveries", "suppressions", "fixture_posts", "calendar_busy", "plans", "subscriptions",
];

export function matches(row: Record<string, unknown>, where?: Record<string, unknown>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v === undefined) continue;
    if (row[k] !== v) return false;
  }
  return true;
}

export function sortRows<R>(rows: R[], opts?: FindOptions<R>): R[] {
  let out = rows;
  if (opts?.orderBy) {
    const k = opts.orderBy;
    const dir = opts.desc ? -1 : 1;
    out = [...rows].sort((a, b) => {
      const av = a[k] as unknown as string | number, bv = b[k] as unknown as string | number;
      return av === bv ? 0 : av > bv ? dir : -dir;
    });
  }
  const off = opts?.offset ?? 0;
  return opts?.limit !== undefined ? out.slice(off, off + opts.limit) : off ? out.slice(off) : out;
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** In-memory store with an undo journal for transactions. */
export class MemoryStore implements Store {
  readonly kind = "memory" as const;
  private data = new Map<string, Map<string, Record<string, unknown>>>();
  private journal: (() => void)[] | null = null;

  constructor() {
    for (const t of TABLES) this.data.set(t, new Map());
  }

  private tbl(t: string) {
    const m = this.data.get(t);
    if (!m) throw new Error(`Unknown table ${t}`);
    return m;
  }

  private checkUnique(table: TableName, row: Record<string, unknown>, selfId?: string) {
    const sets = (UNIQUE[table] ?? []) as string[][];
    if (!sets.length) return;
    for (const fields of sets) {
      if (fields.some((f) => row[f] === null || row[f] === undefined)) continue;
      for (const other of this.tbl(table).values()) {
        if (other.id === selfId) continue;
        if (fields.every((f) => other[f] === row[f])) throw new UniqueViolation(table, fields);
      }
    }
  }

  insert<T extends TableName>(table: T, row: TableMap[T]): TableMap[T] {
    const r = clone(row) as unknown as Record<string, unknown>;
    const m = this.tbl(table);
    if (m.has(r.id as string)) throw new UniqueViolation(table, ["id"]);
    this.checkUnique(table, r);
    m.set(r.id as string, r);
    this.journal?.push(() => m.delete(r.id as string));
    return clone(r) as unknown as TableMap[T];
  }

  get<T extends TableName>(table: T, id: string): TableMap[T] | null {
    const r = this.tbl(table).get(id);
    return r ? (clone(r) as unknown as TableMap[T]) : null;
  }

  update<T extends TableName>(table: T, id: string, patch: Partial<TableMap[T]>): TableMap[T] {
    const m = this.tbl(table);
    const prev = m.get(id);
    if (!prev) throw new AppError("not_found", `${table} ${id} not found`);
    const next = { ...prev, ...clone(patch) } as Record<string, unknown>;
    this.checkUnique(table, next, id);
    m.set(id, next);
    this.journal?.push(() => m.set(id, prev));
    return clone(next) as unknown as TableMap[T];
  }

  find<T extends TableName>(table: T, where?: Partial<TableMap[T]>, opts?: FindOptions<TableMap[T]>): TableMap[T][] {
    const rows: TableMap[T][] = [];
    for (const r of this.tbl(table).values()) if (matches(r, where as Record<string, unknown>)) rows.push(r as unknown as TableMap[T]);
    return clone(sortRows(rows, opts));
  }

  count<T extends TableName>(table: T, where?: Partial<TableMap[T]>): number {
    let n = 0;
    for (const r of this.tbl(table).values()) if (matches(r, where as Record<string, unknown>)) n++;
    return n;
  }

  tx<R>(fn: () => R): R {
    if (this.journal) return fn(); // nested: join outer transaction
    this.journal = [];
    try {
      const out = fn();
      this.journal = null;
      return out;
    } catch (e) {
      const j = this.journal!;
      this.journal = null;
      for (let i = j.length - 1; i >= 0; i--) j[i]();
      throw e;
    }
  }

  snapshot(): string {
    const o: Record<string, unknown[]> = {};
    for (const [t, m] of this.data) o[t] = [...m.values()];
    return JSON.stringify(o);
  }

  restore(json: string) {
    const o = JSON.parse(json) as Record<string, Record<string, unknown>[]>;
    for (const t of TABLES) {
      const m = new Map<string, Record<string, unknown>>();
      for (const r of o[t] ?? []) m.set(r.id as string, r);
      this.data.set(t, m);
    }
  }
}
