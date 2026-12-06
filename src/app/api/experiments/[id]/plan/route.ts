import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { contentHash } from "@/lib/hash";
import { makeDecisionRule, type DecisionRule } from "@/lib/workflow/stats";

// Sets the test plan (expected traffic, assumed baseline click rate, visitors
// to collect) before approval. The decision rule is part of what an approval
// signs, so the current revision is re-hashed: an earlier approval no longer
// matches, and the new plan needs a fresh approval.
const Body = z.object({
  monthly_visitors: z.number().int().min(100).max(10_000_000),
  planned_visitors: z.number().int().min(200).max(10_000_000),
  baseline_rate: z.number().min(0.001).max(0.5),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });

  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("status, decision_rule, current_revision_id").eq("id", id).maybeSingle();
  if (!exp) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (exp.status !== "awaiting_approval" || !exp.current_revision_id) {
    return NextResponse.json({ error: "The test plan can only change while the new version is waiting for approval" }, { status: 409 });
  }
  const old = exp.decision_rule as DecisionRule;
  const decision_rule = makeDecisionRule({ metric: old.metric, conversion_event: old.conversion_event, plan: parsed.data, conversion_targets: old.conversion_targets });

  const { data: snap } = await db.from("page_snapshots").select("sha256").eq("experiment_id", id).single();
  const { data: rev } = await db.from("variant_revisions").select("id, changes").eq("id", exp.current_revision_id).single();
  if (!snap || !rev) return NextResponse.json({ error: "Version not found" }, { status: 404 });
  const content_hash = await contentHash({ baselineSha: snap.sha256, changes: rev.changes, decisionRule: decision_rule });

  const { data: updated, error } = await db
    .from("experiments")
    .update({ decision_rule, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "awaiting_approval")
    .select("id")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!updated) return NextResponse.json({ error: "The experiment moved on; reload" }, { status: 409 });
  const { error: hashErr } = await db.from("variant_revisions").update({ content_hash }).eq("id", rev.id);
  if (hashErr) return NextResponse.json({ error: hashErr.message }, { status: 500 });
  return NextResponse.json({ ok: true, decision_rule, content_hash });
}
