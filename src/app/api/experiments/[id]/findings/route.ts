import { NextResponse } from "next/server";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { kick } from "@/lib/workflow/driver";
import { loadReport, reportMarkdown } from "@/lib/workflow/report";

/** Queue the findings narrative (LLM over code-computed stats, audited by Jev). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  const db = createServiceSupabase();
  const { data, error } = await db
    .from("experiments")
    .update({ pending_step: "findings", lease_until: null, attempts: 0, updated_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["active", "completed", "rollout_pending", "rolled_out", "rollout_rejected"])
    .is("pending_step", null)
    .select("id")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Not ready for findings (or a step is already running)" }, { status: 409 });
  await kick(id);
  return NextResponse.json({ ok: true });
}

/** The report as Markdown (all numbers computed by code). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  try {
    const report = await loadReport(createServiceSupabase(), id);
    return new NextResponse(reportMarkdown(report), {
      headers: { "content-type": "text/markdown; charset=utf-8" },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 404 });
  }
}
