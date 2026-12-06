import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { simulateScenario, SCENARIO_NAMES } from "@/lib/workflow/simulate";
import type { DecisionRule } from "@/lib/workflow/stats";

const Body = z.object({ scenario: z.enum(SCENARIO_NAMES) });

/** Writes a labelled synthetic scenario (source='synthetic'). Only after the
 *  experiment was approved and activated, so the demo follows the real flow. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("status, decision_rule").eq("id", id).maybeSingle();
  if (!exp) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!["active", "completed", "rollout_pending", "rolled_out", "rollout_rejected"].includes(exp.status)) {
    return NextResponse.json({ error: `Experiment is ${exp.status}; approve and activate it first` }, { status: 409 });
  }
  try {
    const result = await simulateScenario(db, id, parsed.data.scenario, exp.decision_rule as DecisionRule);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
