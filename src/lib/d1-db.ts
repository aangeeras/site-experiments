import "server-only";
import { readSession, TEAM_USER } from "./session";

// A stand-in for the supabase-js client backed by Cloudflare D1 (SQLite),
// implementing only the query-builder calls this app makes (the same surface
// as local-db.ts). The schema is migrations/0001_init.sql, applied on first use.
//
// What it handles that Postgres did for us:
//  - JSON columns are TEXT in SQLite: encoded on write, decoded on read.
//  - Booleans are 0/1.
//  - D1 allows at most 100 bound parameters per statement, so multi-row
//    inserts are split into several statements and run as one atomic batch,
//    and in() filters pass their list as a single JSON parameter.
//  - The approval guards (activate_experiment, rollout_experiment,
//    claim_step) were plpgsql functions. Here each is one guarded UPDATE,
//    which is atomic in D1, so the rules still can't be bypassed by a race.

type D1Result<T> = { results: T[]; meta?: { changes?: number } };
type D1Stmt = {
  bind(...values: unknown[]): D1Stmt;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
};
export type D1 = {
  prepare(sql: string): D1Stmt;
  batch<T = Record<string, unknown>>(stmts: D1Stmt[]): Promise<D1Result<T>[]>;
};

const MAX_PARAMS = 100;

/** Columns stored as JSON text, by table. */
const JSON_COLS: Record<string, ReadonlySet<string>> = {
  icps: new Set(["pains", "goals"]),
  experiments: new Set(["detected", "assessment", "decision_rule", "findings", "teardown_request"]),
  page_snapshots: new Set(["blocks"]),
  variant_revisions: new Set(["changes", "claim_check", "functional_check", "projection"]),
  decision_audits: new Set(["input", "rules", "llm", "jev"]),
};
const BOOL_COLS: Record<string, ReadonlySet<string>> = { icps: new Set(["active"]) };

let override: D1 | null = null;
/** Tests pass a D1 binding directly. */
export function setD1ForTests(db: D1 | null) {
  override = db;
}
/** Tests: apply the generated schema the way the Worker does on first use. */
export const ensureSchemaForTests = (db: D1) => ensureSchema(db);

// The schema is applied on first use in each isolate, so a fresh database
// (Wrangler creates it on first deploy) needs no manual migration step. The
// statements are idempotent; once the tables exist this is a single lookup.
let schemaReady: Promise<void> | null = null;
async function ensureSchema(db: D1): Promise<void> {
  const { results } = await db
    .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('icps','experiments','decision_audits','engagement')")
    .all<{ n: number }>();
  if (results[0]?.n === 4) return; // an older database gets the new tables (all statements are idempotent)
  const { D1_SCHEMA } = await import("./d1-schema");
  await db.batch(D1_SCHEMA.map((s) => db.prepare(s)));
}

async function d1(): Promise<D1> {
  if (override) return override;
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const { env } = await getCloudflareContext({ async: true });
  const db = (env as unknown as { DB?: D1 }).DB;
  if (!db) throw new Error("D1 binding DB is missing: add it to wrangler.jsonc (d1_databases)");
  if (!schemaReady) {
    schemaReady = ensureSchema(db).catch((e) => {
      schemaReady = null;
      throw e;
    });
  }
  await schemaReady;
  return db;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
function ident(s: string): string {
  if (!IDENT.test(s)) throw new Error(`d1-db: bad identifier ${s}`);
  return `"${s}"`;
}
function columns(cols: string): string {
  const parts = cols.split(",").map((c) => c.trim()).filter(Boolean);
  if (parts.length === 1 && parts[0] === "*") return "*";
  return parts.map(ident).join(", ");
}
function toParam(v: unknown): unknown {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (v !== null && typeof v === "object") return JSON.stringify(v);
  return v;
}
function fromRow(table: string, r: Record<string, unknown>): Record<string, unknown> {
  const json = JSON_COLS[table];
  const bools = BOOL_COLS[table];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (json?.has(k) && typeof v === "string") {
      try {
        out[k] = JSON.parse(v);
      } catch {
        out[k] = v;
      }
    } else if (bools?.has(k) && typeof v === "number") {
      out[k] = v !== 0;
    } else {
      out[k] = v;
    }
  }
  return out;
}

type Result = { data: unknown; error: { message: string } | null };
type Stmt = { sql: string; params: unknown[] };

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private cols = "*";
  private returning: string | null = null;
  private where: Array<{ sql: string; params: unknown[] }> = [];
  private orders: string[] = [];
  private lim: number | null = null;
  private off: number | null = null;
  private mode: "many" | "single" | "maybe" = "many";
  private rows: Record<string, unknown>[] = [];
  private patch: Record<string, unknown> = {};
  private conflict: string | null = null;
  private ignoreDup = false;

  constructor(private table: string) {
    ident(table);
  }

  select(cols = "*") {
    if (this.op === "select") this.cols = cols;
    else this.returning = cols;
    return this;
  }
  insert(rows: Record<string, unknown> | Record<string, unknown>[]) {
    this.op = "insert";
    this.rows = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(rows: Record<string, unknown> | Record<string, unknown>[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = "upsert";
    this.rows = Array.isArray(rows) ? rows : [rows];
    this.conflict = opts.onConflict ?? null;
    this.ignoreDup = !!opts.ignoreDuplicates;
    return this;
  }
  update(patch: Record<string, unknown>) {
    this.op = "update";
    this.patch = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, v: unknown) {
    this.where.push({ sql: `${ident(col)} = ?`, params: [toParam(v)] });
    return this;
  }
  neq(col: string, v: unknown) {
    this.where.push({ sql: `${ident(col)} <> ?`, params: [toParam(v)] });
    return this;
  }
  lt(col: string, v: unknown) {
    this.where.push({ sql: `${ident(col)} < ?`, params: [toParam(v)] });
    return this;
  }
  in(col: string, vs: unknown[]) {
    if (!vs.length) this.where.push({ sql: "0", params: [] });
    else this.where.push({ sql: `${ident(col)} IN (SELECT value FROM json_each(?))`, params: [JSON.stringify(vs.map(toParam))] });
    return this;
  }
  is(col: string, v: null | boolean) {
    this.where.push({ sql: `${ident(col)} IS ${v === null ? "NULL" : v ? "1" : "0"}`, params: [] });
    return this;
  }
  not(col: string, op: string, v: unknown) {
    if (op === "is" && v === null) this.where.push({ sql: `${ident(col)} IS NOT NULL`, params: [] });
    else throw new Error(`d1-db: unsupported not(${op})`);
    return this;
  }
  order(col: string, opts: { ascending?: boolean } = {}) {
    this.orders.push(`${ident(col)} ${opts.ascending === false ? "DESC" : "ASC"}`);
    return this;
  }
  limit(n: number) {
    this.lim = n;
    return this;
  }
  range(from: number, to: number) {
    this.off = from;
    this.lim = to - from + 1;
    return this;
  }
  single() {
    this.mode = "single";
    return this;
  }
  maybeSingle() {
    this.mode = "maybe";
    return this;
  }

  private whereSql(): { sql: string; params: unknown[] } {
    if (!this.where.length) return { sql: "", params: [] };
    return { sql: ` WHERE ${this.where.map((w) => w.sql).join(" AND ")}`, params: this.where.flatMap((w) => w.params) };
  }

  private statements(): Stmt[] {
    const t = ident(this.table);
    const w = this.whereSql();
    const ret = this.returning ? ` RETURNING ${columns(this.returning)}` : "";
    switch (this.op) {
      case "select": {
        let sql = `SELECT ${columns(this.cols)} FROM ${t}${w.sql}`;
        if (this.orders.length) sql += ` ORDER BY ${this.orders.join(", ")}`;
        if (this.lim != null || this.off != null) sql += ` LIMIT ${this.lim != null ? Number(this.lim) : -1}`;
        if (this.off != null) sql += ` OFFSET ${Number(this.off)}`;
        return [{ sql, params: w.params }];
      }
      case "insert":
      case "upsert": {
        // SQLite has no DEFAULT keyword inside VALUES, so rows are grouped by
        // their key set; each group is split to stay under the param limit.
        const groups = new Map<string, Record<string, unknown>[]>();
        for (const r of this.rows) {
          const keys = Object.keys(r).filter((k) => r[k] !== undefined);
          const sig = keys.join(",");
          if (!groups.has(sig)) groups.set(sig, []);
          groups.get(sig)!.push(r);
        }
        const out: Stmt[] = [];
        for (const [sig, rows] of groups) {
          const keys = sig ? sig.split(",") : [];
          let suffix = "";
          if (this.op === "upsert") {
            const target = (this.conflict ?? "id").split(",").map((c) => ident(c.trim())).join(", ");
            const updatable = keys.filter((k) => !(this.conflict ?? "id").split(",").map((c) => c.trim()).includes(k));
            suffix =
              this.ignoreDup || !updatable.length
                ? ` ON CONFLICT (${target}) DO NOTHING`
                : ` ON CONFLICT (${target}) DO UPDATE SET ${updatable.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(", ")}`;
          }
          if (!keys.length) {
            for (let i = 0; i < rows.length; i++) out.push({ sql: `INSERT INTO ${t} DEFAULT VALUES${ret}`, params: [] });
            continue;
          }
          const per = Math.max(1, Math.floor(MAX_PARAMS / keys.length));
          for (let i = 0; i < rows.length; i += per) {
            const chunk = rows.slice(i, i + per);
            const params: unknown[] = [];
            const values = chunk
              .map((r) => `(${keys.map((k) => (params.push(toParam(r[k])), "?")).join(", ")})`)
              .join(", ");
            out.push({ sql: `INSERT INTO ${t} (${keys.map(ident).join(", ")}) VALUES ${values}${suffix}${ret}`, params });
          }
        }
        return out;
      }
      case "update": {
        const entries = Object.entries(this.patch).filter(([, v]) => v !== undefined);
        if (!entries.length) throw new Error("d1-db: empty update");
        const sets = entries.map(([k]) => `${ident(k)} = ?`).join(", ");
        return [{ sql: `UPDATE ${t} SET ${sets}${w.sql}${ret}`, params: [...entries.map(([, v]) => toParam(v)), ...w.params] }];
      }
      case "delete":
        return [{ sql: `DELETE FROM ${t}${w.sql}${ret}`, params: w.params }];
    }
  }

  async run(): Promise<Result> {
    try {
      const db = await d1();
      const stmts = this.statements();
      let raw: Record<string, unknown>[];
      if (stmts.length === 1) {
        raw = (await db.prepare(stmts[0].sql).bind(...stmts[0].params).all()).results ?? [];
      } else {
        // One batch = one transaction: all chunks land, or none do.
        const res = await db.batch(stmts.map((s) => db.prepare(s.sql).bind(...s.params)));
        raw = res.flatMap((r) => r.results ?? []);
      }
      const rows = raw.map((r) => fromRow(this.table, r));
      const wantsRows = this.op === "select" || this.returning != null;
      if (!wantsRows) return { data: null, error: null };
      if (this.mode === "single") {
        if (rows.length !== 1) return { data: null, error: { message: `expected 1 row, got ${rows.length}` } };
        return { data: rows[0], error: null };
      }
      if (this.mode === "maybe") {
        if (rows.length > 1) return { data: null, error: { message: `expected at most 1 row, got ${rows.length}` } };
        return { data: rows[0] ?? null, error: null };
      }
      return { data: rows, error: null };
    } catch (e) {
      return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
    }
  }

  then<A = Result, B = never>(onfulfilled?: ((v: Result) => A | PromiseLike<A>) | null, onrejected?: ((r: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(onfulfilled, onrejected);
  }
}

// ---------------------------------------------------------------------------
// Approval guards and the job claim (ports of the plpgsql functions).
// ---------------------------------------------------------------------------

const nowIso = () => new Date().toISOString();

async function activateExperiment(db: D1, id: string): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE experiments SET status = 'active', updated_at = ?
        WHERE id = ? AND status = 'awaiting_approval'
          AND EXISTS (SELECT 1 FROM variant_revisions r
                       WHERE r.id = experiments.current_revision_id
                         AND json_extract(r.functional_check, '$.passed') = 1
                         AND EXISTS (SELECT 1 FROM approvals a
                                      WHERE a.experiment_id = experiments.id AND a.revision_id = r.id
                                        AND a.kind = 'activate' AND a.decision = 'approved'
                                        AND a.content_hash = r.content_hash))
        RETURNING id`
    )
    .bind(nowIso(), id)
    .all();
  if (res.results.length) return;
  // Nothing changed: work out which rule stopped it, for the same messages as Postgres.
  const exp = await db.prepare("SELECT status, current_revision_id FROM experiments WHERE id = ?").bind(id).all<{ status: string; current_revision_id: string | null }>();
  const e = exp.results[0];
  if (!e) throw new Error("experiment not found");
  if (e.status !== "awaiting_approval") throw new Error(`experiment is ${e.status}, not awaiting_approval`);
  const rev = await db
    .prepare("SELECT rev_no, json_extract(functional_check, '$.passed') AS passed FROM variant_revisions WHERE id = ?")
    .bind(e.current_revision_id)
    .all<{ rev_no: number; passed: number | null }>();
  const r = rev.results[0];
  if (!r) throw new Error("no current revision");
  if (r.passed !== 1) throw new Error(`functional check has not passed for revision ${r.rev_no}`);
  throw new Error("no approval matches the current content hash");
}

async function rolloutExperiment(db: D1, id: string, arm: string): Promise<void> {
  const res = await db
    .prepare(
      `UPDATE experiments SET status = 'rolled_out', rollout_arm = ?, updated_at = ?
        WHERE id = ? AND status = 'rollout_pending'
          AND EXISTS (SELECT 1 FROM variant_revisions r JOIN approvals a ON a.revision_id = r.id
                       WHERE r.id = experiments.current_revision_id
                         AND a.experiment_id = experiments.id
                         AND a.kind = 'rollout' AND a.decision = 'approved'
                         AND a.content_hash = r.content_hash || ':' || ?)
        RETURNING id`
    )
    .bind(arm, nowIso(), id, arm)
    .all();
  if (res.results.length) return;
  const exp = await db.prepare("SELECT status FROM experiments WHERE id = ?").bind(id).all<{ status: string }>();
  const e = exp.results[0];
  if (!e) throw new Error("experiment not found");
  if (e.status !== "rollout_pending") throw new Error(`experiment is ${e.status}, not rollout_pending`);
  throw new Error(`no rollout approval for arm ${arm}`);
}

async function claimStep(db: D1, id: string, leaseSeconds: number): Promise<string | null> {
  const now = new Date();
  const res = await db
    .prepare(
      `UPDATE experiments
          SET lease_until = ?, attempts = attempts + 1, updated_at = ?
        WHERE id = ? AND pending_step IS NOT NULL AND (lease_until IS NULL OR lease_until < ?)
        RETURNING pending_step`
    )
    .bind(new Date(now.getTime() + leaseSeconds * 1000).toISOString(), now.toISOString(), id, now.toISOString())
    .all<{ pending_step: string }>();
  return res.results[0]?.pending_step ?? null;
}

/** Largest value D1 stores in one column, with headroom (the hard limit is 2 MB). */
export const D1_MAX_VALUE_BYTES = 1_900_000;

export function d1Client() {
  return {
    from: (table: string) => new Query(table),
    async rpc(fn: string, args: Record<string, unknown> = {}): Promise<Result> {
      try {
        const db = await d1();
        const id = String(args.p_experiment_id ?? "");
        switch (fn) {
          case "activate_experiment":
            await activateExperiment(db, id);
            return { data: null, error: null };
          case "rollout_experiment":
            await rolloutExperiment(db, id, String(args.p_arm));
            return { data: null, error: null };
          case "claim_step":
            return { data: await claimStep(db, id, Number(args.p_lease_seconds)), error: null };
          default:
            throw new Error(`d1-db: unknown function ${fn}`);
        }
      } catch (e) {
        return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
      }
    },
    auth: {
      async getClaims() {
        const { cookies } = await import("next/headers");
        const ok = await readSession((await cookies()).get("xp_session")?.value);
        return { data: ok ? { claims: { sub: TEAM_USER.sub, email: TEAM_USER.email } } : null, error: null };
      },
      async getUser() {
        const { data } = await this.getClaims();
        return { data: { user: data ? { id: TEAM_USER.sub, email: TEAM_USER.email } : null }, error: null };
      },
      async signOut() {
        return { error: null };
      },
    },
  };
}
