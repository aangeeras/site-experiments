import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { simulateScenario, SCENARIO_NAMES } from "@/lib/workflow/simulate";
import type { DecisionRule } from "@/lib/workflow/stats";

const Body = z.object({ scenario: z.enum(SCENARIO_NAMES) });

/** Writes a labelled synthetic run (source='synthetic') and returns it in
 *  visitor order for the screen to play back. Only after the experiment was
 *  approved and activated, so the simulation follows the real flow. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("status, decision_rule, current_revision_id").eq("id", id).maybeSingle();
  if (!exp) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!["active", "completed", "rollout_pending", "rolled_out", "rollout_rejected"].includes(exp.status)) {
    return NextResponse.json({ error: `Experiment is ${exp.status}; approve and activate it first` }, { status: 409 });
  }
  // "If our estimate is right": After v1's true lift is the checklist estimate of the approved version.
  let estimateLift: number | undefined;
  if (parsed.data.scenario === "estimate") {
    const { data: rev } = await db.from("variant_revisions").select("projection").eq("id", exp.current_revision_id).maybeSingle();
    estimateLift = (rev?.projection as { relative_lift?: { mid?: number } } | null)?.relative_lift?.mid;
    if (typeof estimateLift !== "number") return NextResponse.json({ error: "No estimate for this version yet" }, { status: 409 });
  }
  try {
    const result = await simulateScenario(db, id, parsed.data.scenario, exp.decision_rule as DecisionRule, { estimateLift });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
