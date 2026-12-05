import { beforeAll, describe, expect, it } from "vitest";

// Boots the real supabase/init.sql in an in-memory PGlite and exercises the
// approval guards through the local query adapter.
process.env.LOCAL_DB_DIR = "memory://";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
beforeAll(async () => {
  const { localClient } = await import("@/lib/local-db");
  db = localClient();
}, 60_000);

async function makeExperiment() {
  const { data: exp, error } = await db
    .from("experiments")
    .insert({ input_kind: "text", status: "awaiting_approval", decision_rule: { p: 0.95 } })
    .select("id")
    .single();
  expect(error).toBeNull();
  const { data: rev } = await db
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
  await db.from("experiments").update({ current_revision_id: rev.id }).eq("id", exp.id);
  return { id: exp.id as string, revId: rev.id as string };
}

describe("local database (PGlite + init.sql)", () => {
  it("seeds the ICP table", async () => {
    const { data } = await db.from("icps").select("id, name").eq("active", true).order("sort");
    expect(data.length).toBeGreaterThan(0);
  });

  it("refuses activation without a matching approval, then activates", async () => {
    const { id, revId } = await makeExperiment();
    let r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error?.message).toMatch(/no approval matches/);

    // approval for a different (stale) hash still refused
    await db.from("approvals").insert({ experiment_id: id, revision_id: revId, kind: "activate", content_hash: "b".repeat(64), decision: "approved" });
    r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error?.message).toMatch(/no approval matches/);

    await db.from("approvals").insert({ experiment_id: id, revision_id: revId, kind: "activate", content_hash: "a".repeat(64), decision: "approved" });
    r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error).toBeNull();
    const { data } = await db.from("experiments").select("status").eq("id", id).single();
    expect(data.status).toBe("active");
  });

  it("refuses activation when the functional check failed", async () => {
    const { id, revId } = await makeExperiment();
    await db.from("variant_revisions").update({ functional_check: { passed: false } }).eq("id", revId);
    await db.from("approvals").insert({ experiment_id: id, revision_id: revId, kind: "activate", content_hash: "a".repeat(64), decision: "approved" });
    const r = await db.rpc("activate_experiment", { p_experiment_id: id });
    expect(r.error?.message).toMatch(/functional check/);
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
});
