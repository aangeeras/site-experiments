import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_USER } from "./local-mode";

// A small stand-in for the supabase-js client, backed by PGlite (Postgres in
// WASM), implementing only the query-builder calls this app makes. It runs
// the real supabase/init.sql, so the approval guards (activate_experiment,
// rollout_experiment, claim_step) are the same SQL as production.

type PG = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const g = globalThis as unknown as { __localPg?: Promise<PG> };

async function boot(): Promise<PG> {
  const { PGlite } = await import("@electric-sql/pglite");
  // LOCAL_DB_DIR=memory:// gives a throwaway in-memory database (tests).
  const dir = process.env.LOCAL_DB_DIR || join(process.cwd(), ".local-db");
  const pg = (await PGlite.create(dir)) as unknown as PG;
  const init = readFileSync(join(process.cwd(), "supabase/init.sql"), "utf8").replace(
    /create extension if not exists "pgcrypto";/i,
    "" // gen_random_uuid() is built in
  );
  // Supabase's API roles, so the grants in init.sql apply unchanged.
  await pg.exec(`do $$ begin
    begin create role anon nologin; exception when duplicate_object then null; end;
    begin create role authenticated nologin; exception when duplicate_object then null; end;
    begin create role service_role nologin; exception when duplicate_object then null; end;
  end $$;`);
  await pg.exec(init);
  return pg;
}

export function localPg(): Promise<PG> {
  if (!g.__localPg) {
    g.__localPg = boot().catch((e) => {
      g.__localPg = undefined;
      throw e;
    });
  }
  return g.__localPg;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
function ident(s: string): string {
  if (!IDENT.test(s)) throw new Error(`local-db: bad identifier ${s}`);
  return `"${s}"`;
}
function columns(cols: string): string {
  const parts = cols.split(",").map((c) => c.trim()).filter(Boolean);
  if (parts.length === 1 && parts[0] === "*") return "*";
  return parts.map(ident).join(", ");
}
function toParam(v: unknown): unknown {
  if (v !== null && typeof v === "object" && !(v instanceof Date)) return JSON.stringify(v);
  return v;
}
function fromRow(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    out[k] = v instanceof Date ? v.toISOString() : typeof v === "bigint" ? Number(v) : v;
  }
  return out;
}

type Result = { data: unknown; error: { message: string } | null };

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private cols = "*";
  private returning: string | null = null;
  private where: string[] = [];
  private params: unknown[] = [];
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

  private p(v: unknown) {
    this.params.push(toParam(v));
    return `$${this.params.length}`;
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
    this.where.push(`${ident(col)} = ${this.p(v)}`);
    return this;
  }
  neq(col: string, v: unknown) {
    this.where.push(`${ident(col)} <> ${this.p(v)}`);
    return this;
  }
  lt(col: string, v: unknown) {
    this.where.push(`${ident(col)} < ${this.p(v)}`);
    return this;
  }
  in(col: string, vs: unknown[]) {
    if (!vs.length) this.where.push("false");
    else this.where.push(`${ident(col)} in (${vs.map((v) => this.p(v)).join(", ")})`);
    return this;
  }
  is(col: string, v: null | boolean) {
    this.where.push(`${ident(col)} is ${v === null ? "null" : v ? "true" : "false"}`);
    return this;
  }
  not(col: string, op: string, v: unknown) {
    if (op === "is" && v === null) this.where.push(`${ident(col)} is not null`);
    else throw new Error(`local-db: unsupported not(${op})`);
    return this;
  }
  order(col: string, opts: { ascending?: boolean } = {}) {
    this.orders.push(`${ident(col)} ${opts.ascending === false ? "desc" : "asc"}`);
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

  private build(): string {
    const t = `public.${ident(this.table)}`;
    const w = this.where.length ? ` where ${this.where.join(" and ")}` : "";
    const ret = this.returning ? ` returning ${columns(this.returning)}` : "";
    switch (this.op) {
      case "select": {
        let s = `select ${columns(this.cols)} from ${t}${w}`;
        if (this.orders.length) s += ` order by ${this.orders.join(", ")}`;
        if (this.lim != null) s += ` limit ${Number(this.lim)}`;
        if (this.off != null) s += ` offset ${Number(this.off)}`;
        return s;
      }
      case "insert":
      case "upsert": {
        const keys = [...new Set(this.rows.flatMap((r) => Object.keys(r)))];
        const values = this.rows
          .map((r) => `(${keys.map((k) => (k in r ? this.p(r[k]) : "default")).join(", ")})`)
          .join(", ");
        let s = `insert into ${t} (${keys.map(ident).join(", ")}) values ${values}`;
        if (this.op === "upsert") {
          const target = (this.conflict ?? "id").split(",").map((c) => ident(c.trim())).join(", ");
          s += this.ignoreDup
            ? ` on conflict (${target}) do nothing`
            : ` on conflict (${target}) do update set ${keys.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(", ")}`;
        }
        return s + ret;
      }
      case "update": {
        const sets = Object.entries(this.patch).map(([k, v]) => `${ident(k)} = ${this.p(v)}`);
        // build() appends where params after the set params, so rebuild order
        return `update ${t} set ${sets.join(", ")}${w}${ret}`;
      }
      case "delete":
        return `delete from ${t}${w}${ret}`;
    }
  }

  async run(): Promise<Result> {
    try {
      const pg = await localPg();
      let sql: string;
      if (this.op === "update") {
        // set-params must come first: re-number by building sets before filters
        const whereSql = this.where;
        const whereParams = this.params;
        this.where = [];
        this.params = [];
        const sets = Object.entries(this.patch).map(([k, v]) => `${ident(k)} = ${this.p(v)}`);
        const offset = this.params.length;
        const renum = whereSql.map((c) => c.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + offset}`));
        this.params.push(...whereParams);
        const ret = this.returning ? ` returning ${columns(this.returning)}` : "";
        sql = `update public.${ident(this.table)} set ${sets.join(", ")}${renum.length ? ` where ${renum.join(" and ")}` : ""}${ret}`;
      } else {
        sql = this.build();
      }
      const res = await pg.query<Record<string, unknown>>(sql, this.params);
      const rows = res.rows.map(fromRow);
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

export function localClient() {
  return {
    from: (table: string) => new Query(table),
    async rpc(fn: string, args: Record<string, unknown> = {}): Promise<Result> {
      try {
        const pg = await localPg();
        const keys = Object.keys(args);
        const params = keys.map((k) => toParam(args[k]));
        const sql = `select public.${ident(fn)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ")}) as r`;
        const res = await pg.query<{ r: unknown }>(sql, params);
        return { data: res.rows[0]?.r ?? null, error: null };
      } catch (e) {
        return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
      }
    },
    auth: {
      async getClaims() {
        return { data: { claims: { sub: LOCAL_USER.sub, email: LOCAL_USER.email } }, error: null };
      },
      async getUser() {
        return { data: { user: { id: LOCAL_USER.sub, email: LOCAL_USER.email } }, error: null };
      },
      async signOut() {
        return { error: null };
      },
    },
  };
}
