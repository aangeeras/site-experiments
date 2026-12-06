import { NextResponse } from "next/server";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { rebuildExperiment } from "@/lib/workflow/steps";

/** Re-runs phase 2 (version B, or C with ?version=C) for a finished teardown. Changes nothing else. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  try {
    const version = new URL(req.url).searchParams.get("version") === "C" ? "C" : "B";
    const rebuild = await rebuildExperiment(createServiceSupabase(), id, version);
    if (rebuild?.status === "failed") return NextResponse.json({ error: `The rebuild failed: ${rebuild.error}` }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
