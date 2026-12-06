import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import { d1Client, ensureSchemaForTests, setD1ForTests, type D1 } from "@/lib/d1-db";
import { D1_SCHEMA } from "@/lib/d1-schema";

// Runs migrations/0001_init.sql in Wrangler's local D1 (the same SQLite
// engine as Cloudflare) and exercises the query adapter and approval guards,
// mirroring tests/local-db.test.ts.

let proxy: Awaited<ReturnType<typeof getPlatformProxy>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;

/** Split the migration into statements (no semicolons inside its literals). */
function statements(sql: string): string[] {
  return sql
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

beforeAll(async () => {
  // A throwaway config holding only the D1 binding, with nothing persisted.
  const dir = mkdtempSync(join(tmpdir(), "d1-test-"));
  const config = join(dir, "wrangler.json");
  writeFileSync(
    config,
    JSON.stringify({
      name: "d1-test",
      compatibility_date: "2026-11-01",
      d1_databases: [{ binding: "DB", database_name: "d1-test", database_id: "d1-test" }],
    })
  );
  proxy = await getPlatformProxy({ configPath: config, persist: false });
  const raw = (proxy.env as { DB: unknown }).DB as D1;
  // Applied the way the Worker does it on first use (the generated schema).
  await ensureSchemaForTests(raw);
  setD1ForTests(raw);
  db = d1Client();
}, 60_000);

afterAll(async () => {
  setD1ForTests(null);
  await proxy?.dispose();
});

async function makeExperiment() {
  const { data: exp, error } = await db
    .from("experiments")
    .insert({ input_kind: "text", status: "awaiting_approval", decision_rule: { p: 0.95 } })
    .select("id")
    .single();
  expect(error).toBeNull();
  const { data: rev, error: rErr } = await db
    .from("variant_revisions")
    .insert({
      experiment_id: exp.id,
      rev_no: 1,
      changes: [{ block_id: "b1" }],
      variant_html: "<p>B</p>",
      content_hash: "a".repeat(64),
      functional_check: { passed: true },
    })
    .select("id")
    .single();
  expect(rErr).toBeNull();
  await db.from("experiments").update({ current_revision_id: rev.id }).eq("id", exp.id);
  return { id: exp.id as string, revId: rev.id as string };
}

describe("Cloudflare D1 database (migrations + d1-db adapter)", () => {
  it("src/lib/d1-schema.ts is up to date with migrations/ (npm run gen:d1-schema)", () => {
    const files = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
    const fromSql = files.flatMap((f) => statements(readFileSync(`migrations/${f}`, "utf8"))).filter((s) => !/^PRAGMA\b/i.test(s));
    expect(D1_SCHEMA).toEqual(fromSql);
  });

  it("applying the schema twice is harmless", async () => {
    const { results } = await (proxy.env as { DB: D1 }).DB.prepare("SELECT count(*) AS n FROM icps").all<{ n: number }>();
    await ensureSchemaForTests((proxy.env as { DB: D1 }).DB);
    const again = await (proxy.env as { DB: D1 }).DB.prepare("SELECT count(*) AS n FROM icps").all<{ n: number }>();
    expect(again.results[0].n).toBe(results[0].n);
  });

  it("seeds the ICP table, decoding JSON arrays and booleans", async () => {
    const { data, error } = await db.from("icps").select("id, name, pains, active").eq("active", true).order("sort");
    expect(error).toBeNull();
    expect(data.length).toBe(6);
    expect(Array.isArray(data[0].pains)).toBe(true);
    expect(data[0].active).toBe(true);
  });

  it("generates v4 UUIDs and ISO timestamps by default", async () => {
    const { id } = await makeExperiment();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const { data } = await db.from("experiments").select("created_at, decision_rule").eq("id", id).single();
    expect(new Date(data.created_at).toISOString()).toBe(data.created_at);
    expect(data.decision_rule).toEqual({ p: 0.95 });
  });

  it("refuses activation without a matching approval, then activates", async () => {
    const { id, revId } = await makeExperiment();
    let r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error?.message).toMatch(/no approval matches/);

    await db.from("approvals").insert({ experiment_id: id, revision_id: revId, kind: "activate", content_hash: "b".repeat(64), decision: "approved" });
    r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error?.message).toMatch(/no approval matches/);

    await db.from("approvals").insert({ experiment_id: id, revision_id: revId, kind: "activate", content_hash: "a".repeat(64), decision: "approved" });
    r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error).toBeNull();
    const { data } = await db.from("experiments").select("status").eq("id", id).single();
    expect(data.status).toBe("active");

    r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error?.message).toMatch(/is active, not awaiting_approval/);
  });

  it("refuses activation when the functional check failed", async () => {
    const { id, revId } = await makeExperiment();
    await db.from("variant_revisions").update({ functional_check: { passed: false } }).eq("id", revId);
    await db.from("approvals").insert({ experiment_id: id, revision_id: revId, kind: "activate", content_hash: "a".repeat(64), decision: "approved" });
    const r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error?.message).toMatch(/functional check/);
  });

  it("rolls out only the approved arm", async () => {
    const { id, revId } = await makeExperiment();
    await db.from("experiments").update({ status: "rollout_pending" }).eq("id", id);
    await db.from("approvals").insert({ experiment_id: id, revision_id: revId, kind: "rollout", content_hash: "a".repeat(64) + ":B", decision: "approved" });
    let r = await db.rpc("rollout_experiment", { p_experiment_id: id, p_arm: "A" });
    expect(r.error?.message).toMatch(/no rollout approval for arm A/);
    r = await db.rpc("rollout_experiment", { p_experiment_id: id, p_arm: "B" });
    expect(r.error).toBeNull();
    const { data } = await db.from("experiments").select("status, rollout_arm").eq("id", id).single();
    expect(data).toEqual({ status: "rolled_out", rollout_arm: "B" });
  });

  it("claims a step lease exactly once", async () => {
    const { id } = await makeExperiment();
    await db.from("experiments").update({ pending_step: "verify", lease_until: null }).eq("id", id);
    const a = await db.rpc("claim_step", { p_experiment_id: id, p_lease_seconds: 60 });
    const b = await db.rpc("claim_step", { p_experiment_id: id, p_lease_seconds: 60 });
    expect(a.data).toBe("verify");
    expect(b.data).toBeNull();
  });

  it("dedupes events and rolls them up in experiment_counts", async () => {
    const { id } = await makeExperiment();
    const ev = { experiment_id: id, visitor_id: "v1", arm: "B", type: "conversion", source: "real" };
    await db.from("events").upsert(ev, { onConflict: "experiment_id,visitor_id,type", ignoreDuplicates: true });
    await db.from("events").upsert(ev, { onConflict: "experiment_id,visitor_id,type", ignoreDuplicates: true });
    await db.from("events").insert({ ...ev, type: "exposure" });
    const { data } = await db.from("experiment_counts").select("*").eq("experiment_id", id).in("source", ["real", "synthetic"]);
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ arm: "B", exposures: 1, conversions: 1 });
  });

  it("inserts 1,000 rows in one call despite D1's 100-parameter limit", async () => {
    const { id } = await makeExperiment();
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      experiment_id: id,
      visitor_id: `s${i}`,
      arm: i % 2 ? "B" : "A",
      type: "exposure",
      source: "synthetic",
      scenario: "clear",
    }));
    const { error } = await db.from("events").insert(rows);
    expect(error).toBeNull();
    const { data } = await db.from("experiment_counts").select("arm, exposures").eq("experiment_id", id).order("arm");
    expect(data).toEqual([
      { arm: "A", exposures: 500 },
      { arm: "B", exposures: 500 },
    ]);
  });

  it("rolls back a multi-statement insert when one chunk fails", async () => {
    const { id } = await makeExperiment();
    const rows = Array.from({ length: 40 }, (_, i) => ({ experiment_id: id, visitor_id: `r${i}`, arm: i === 39 ? "C" : "A", source: "real" }));
    const { error } = await db.from("assignments").insert(rows);
    expect(error?.message).toMatch(/CHECK/i);
    const { data } = await db.from("assignments").select("visitor_id").eq("experiment_id", id);
    expect(data).toHaveLength(0);
  });

  it("update with filters keeps parameter order right", async () => {
    const { id } = await makeExperiment();
    const { data } = await db
      .from("experiments")
      .update({ status: "rejected", error: null })
      .eq("id", id)
      .in("status", ["awaiting_approval"])
      .select("id")
      .maybeSingle();
    expect(data?.id).toBe(id);
    const again = await db.from("experiments").update({ status: "rejected" }).eq("id", id).in("status", ["awaiting_approval"]).select("id").maybeSingle();
    expect(again.data).toBeNull();
  });

  it("supports is/not-null filters, range and maybeSingle on no rows", async () => {
    const { id } = await makeExperiment();
    const { data: pending } = await db.from("experiments").select("id").eq("id", id).is("pending_step", null);
    expect(pending).toHaveLength(1);
    const { data: withRev } = await db.from("experiments").select("id").eq("id", id).not("current_revision_id", "is", null);
    expect(withRev).toHaveLength(1);
    const { data: page } = await db.from("icps").select("id").order("sort").range(1, 2);
    expect(page.map((r: { id: string }) => r.id)).toEqual(["growth-insurance", "growth-real-estate"]);
    const none = await db.from("experiments").select("id").eq("id", "nope").maybeSingle();
    expect(none).toEqual({ data: null, error: null });
  });

  it("records engagement once per visitor, section and button kind, and rolls it up", async () => {
    const { id } = await makeExperiment();
    const row = { experiment_id: id, visitor_id: "v1", arm: "B", source: "real", kind: "click", section: 2, label: "Pricing", cta_kind: "sales" };
    for (let i = 0; i < 2; i++) {
      const { error } = await db.from("engagement").upsert(row, { onConflict: "experiment_id,visitor_id,kind,section,cta_kind", ignoreDuplicates: true });
      expect(error).toBeNull();
    }
    await db.from("engagement").upsert({ ...row, kind: "section", cta_kind: "" }, { onConflict: "experiment_id,visitor_id,kind,section,cta_kind", ignoreDuplicates: true });
    await db.from("engagement").upsert({ ...row, visitor_id: "v2", kind: "section", cta_kind: "" }, { onConflict: "experiment_id,visitor_id,kind,section,cta_kind", ignoreDuplicates: true });
    const { data } = await db.from("engagement_counts").select("*").eq("experiment_id", id).in("source", ["real", "synthetic"]).order("kind");
    expect(data.map((r: { kind: string; cta_kind: string; visitors: number }) => [r.kind, r.cta_kind, r.visitors])).toEqual([
      ["click", "sales", 1],
      ["section", "", 2],
    ]);
    const bad = await db.from("engagement").insert({ ...row, visitor_id: "v3", cta_kind: "other" });
    expect(bad.error?.message).toMatch(/CHECK/i);
  });

  it("adds the new engagement table to a database created before it existed", async () => {
    const raw = (proxy.env as { DB: D1 }).DB;
    await raw.prepare("DROP VIEW IF EXISTS engagement_counts").run();
    await raw.prepare("DROP TABLE IF EXISTS engagement").run();
    const before = await raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('engagement','engagement_counts')").all<{ n: number }>();
    expect(before.results[0].n).toBe(0);
    await ensureSchemaForTests(raw);
    const after = await raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('engagement','engagement_counts')").all<{ n: number }>();
    expect(after.results[0].n).toBe(2);
    // Existing data is untouched (the statements are idempotent).
    const icps = await raw.prepare("SELECT count(*) AS n FROM icps").all<{ n: number }>();
    expect(icps.results[0].n).toBe(6);
  });
});
