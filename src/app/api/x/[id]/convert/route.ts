import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServiceSupabase } from "@/lib/supabase/service";
import { VISITOR_COOKIE } from "@/lib/workflow/assign";
import { readBeacon, recordEngagement, recordEvent } from "@/lib/workflow/sandbox";


/** Conversion beacon from the sandbox page. Only counts for an active
 *  experiment, for a visitor who was assigned (and exposed) by /x/[id]. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const visitor = (await cookies()).get(VISITOR_COOKIE)?.value;
  if (!visitor) return new NextResponse(null, { status: 204 });
  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("status").eq("id", id).maybeSingle();
  if (exp?.status !== "active") return new NextResponse(null, { status: 204 });
  const { data: a } = await db
    .from("assignments")
    .select("arm")
    .eq("experiment_id", id)
    .eq("visitor_id", visitor)
    .eq("source", "real")
    .maybeSingle();
  if (!a) return new NextResponse(null, { status: 204 });
  try {
    await recordEvent(db, { experiment_id: id, visitor_id: visitor, arm: a.arm, type: "conversion", source: "real" });
    // Which next step, and where on the page (secondary metrics).
    const beacon = await readBeacon(req);
    if (beacon.kind) {
      await recordEngagement(db, { experiment_id: id, visitor_id: visitor, arm: a.arm, source: "real", kind: "click", section: beacon.section, label: beacon.label, cta_kind: beacon.kind });
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  return new NextResponse(null, { status: 204 });
}
