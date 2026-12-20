// SQLite implementation of the Store port (node:sqlite, WAL mode so the web,
// worker and scheduler processes can share one database file).
// Rows are stored as JSON documents with real unique/plain indexes on
// json_extract expressions, generated from the same constraint table the
// in-memory store enforces.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { AppError } from "../core/errors.js";
import type { FindOptions, Store } from "../core/store.js";
import { INDEXED, TABLES, UNIQUE, UniqueViolation } from "../core/store.js";
import type { TableMap, TableName } from "../core/types.js";

const COL = (f: string) => (f === "id" ? "id" : f === "workspaceId" ? "workspace_id" : `json_extract(data, '$.${f}')`);

export function schemaSql(): string[] {
  const out: string[] = [];
  for (const t of TABLES) {
    out.push(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)))`);
    out.push(`CREATE INDEX IF NOT EXISTS ix_${t}_ws ON ${t}(workspace_id, created_at)`);
    ((UNIQUE[t] ?? []) as string[][]).forEach((fields, i) => out.push(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${t}_${i} ON ${t}(${fields.map(COL).join(", ")})`));
    for (const f of INDEXED[t] ?? []) out.push(`CREATE INDEX IF NOT EXISTS ix_${t}_${f} ON ${t}(${COL(f)})`);
  }
  return out;
}

export const MIGRATIONS: { version: number; name: string; up: string[] }[] = [
  { version: 1, name: "init_document_tables", up: schemaSql() },
  { version: 2, name: "jobs_runnable_index", up: [`CREATE INDEX IF NOT EXISTS ix_jobs_runnable ON jobs(json_extract(data, '$.status'), json_extract(data, '$.runAfter'))`] },
  { version: 3, name: "billing_plans_subscriptions", up: schemaSql().filter((s) => /\b(plans|subscriptions)\b/.test(s)) },
];

function bind(v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number" || typeof v === "string") return v;
  return JSON.stringify(v);
}

export class SqliteStore implements Store {
  readonly kind = "sqlite" as const;
  readonly db: DatabaseSync;
  private depth = 0;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA busy_timeout = 10000");
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA synchronous = NORMAL");
  }

  migrate(): number[] {
    this.db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
    const done = new Set((this.db.prepare("SELECT version FROM schema_migrations").all() as { version: number }[]).map((r) => r.version));
    const applied: number[] = [];
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      this.tx(() => {
        if (this.db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?").get(m.version)) return; // another process won the race
        for (const sql of m.up) this.db.exec(sql);
        this.db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(m.version, m.name, new Date().toISOString());
      });
      applied.push(m.version);
    }
    return applied;
  }

  private mapError(table: TableName, e: unknown): never {
    const msg = e instanceof Error ? e.message : String(e);
    if (/UNIQUE constraint failed/i.test(msg)) {
      const idx = msg.match(/index '?ux_\w+?_(\d+)'?/);
      const fields = idx ? ((UNIQUE[table] ?? []) as string[][])[Number(idx[1])] ?? ["unknown"] : /\.id\b/.test(msg) ? ["id"] : this.guessFields(table, msg);
      throw new UniqueViolation(table, fields);
    }
    throw e;
  }

  private guessFields(table: TableName, msg: string): string[] {
    const sets = (UNIQUE[table] ?? []) as string[][];
    return sets.find((s) => s.every((f) => msg.includes(f))) ?? sets[0] ?? ["unknown"];
  }

  insert<T extends TableName>(table: T, row: TableMap[T]): TableMap[T] {
    const r = row as unknown as Record<string, unknown>;
    try {
      this.db.prepare(`INSERT INTO ${table} (id, workspace_id, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?)`).run(r.id as string, r.workspaceId as string, r.createdAt as string, r.updatedAt as string, JSON.stringify(row));
    } catch (e) {
      this.mapError(table, e);
    }
    return JSON.parse(JSON.stringify(row));
  }

  get<T extends TableName>(table: T, id: string): TableMap[T] | null {
    const r = this.db.prepare(`SELECT data FROM ${table} WHERE id = ?`).get(id) as { data: string } | undefined;
    return r ? (JSON.parse(r.data) as TableMap[T]) : null;
  }

  update<T extends TableName>(table: T, id: string, patch: Partial<TableMap[T]>): TableMap[T] {
    return this.tx(() => {
      const prev = this.get(table, id);
      if (!prev) throw new AppError("not_found", `${table} ${id} not found`);
      const next = { ...prev, ...JSON.parse(JSON.stringify(patch)) } as TableMap[T];
      const n = next as unknown as Record<string, unknown>;
      try {
        this.db.prepare(`UPDATE ${table} SET updated_at = ?, data = ? WHERE id = ?`).run((n.updatedAt as string) ?? new Date().toISOString(), JSON.stringify(next), id);
      } catch (e) {
        this.mapError(table, e);
      }
      return next;
    });
  }

  private where(where?: Record<string, unknown>): { sql: string; params: (string | number | null)[] } {
    const parts: string[] = [];
    const params: (string | number | null)[] = [];
    for (const [k, v] of Object.entries(where ?? {})) {
      if (v === undefined) continue;
      if (v === null) parts.push(`${COL(k)} IS NULL`);
      else {
        parts.push(`${COL(k)} = ?`);
        params.push(bind(v));
      }
    }
    return { sql: parts.length ? `WHERE ${parts.join(" AND ")}` : "", params };
  }

  find<T extends TableName>(table: T, where?: Partial<TableMap[T]>, opts?: FindOptions<TableMap[T]>): TableMap[T][] {
    const w = this.where(where as Record<string, unknown>);
    let sql = `SELECT data FROM ${table} ${w.sql}`;
    if (opts?.orderBy) sql += ` ORDER BY ${COL(opts.orderBy)} ${opts.desc ? "DESC" : "ASC"}`;
    if (opts?.limit !== undefined) sql += ` LIMIT ${Math.max(0, Math.floor(opts.limit))} OFFSET ${Math.max(0, Math.floor(opts.offset ?? 0))}`;
    return (this.db.prepare(sql).all(...w.params) as { data: string }[]).map((r) => JSON.parse(r.data));
  }

  count<T extends TableName>(table: T, where?: Partial<TableMap[T]>): number {
    const w = this.where(where as Record<string, unknown>);
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${w.sql}`).get(...w.params) as { n: number }).n;
  }

  tx<R>(fn: () => R): R {
    if (this.depth > 0) {
      const sp = `sp_${this.depth}`;
      this.depth++;
      this.db.exec(`SAVEPOINT ${sp}`);
      try {
        const out = fn();
        this.db.exec(`RELEASE ${sp}`);
        return out;
      } catch (e) {
        this.db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
      } finally {
        this.depth--;
      }
    }
    this.depth++;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.depth--;
    }
  }

  close() {
    this.db.close();
  }
}
