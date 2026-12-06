import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServiceSupabase } from "@/lib/supabase/service";
import { VISITOR_COOKIE } from "@/lib/workflow/assign";
import { readBeacon, recordEngagement } from "@/lib/workflow/sandbox";

/** A section the visitor scrolled to (secondary metric). Same rules as the
 *  conversion beacon: only for an active experiment and an assigned visitor. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const visitor = (await cookies()).get(VISITOR_COOKIE)?.value;
  if (!visitor) return new NextResponse(null, { status: 204 });
  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("status").eq("id", id).maybeSingle();
  if (exp?.status !== "active") return new NextResponse(null, { status: 204 });
  const { data: a } = await db.from("assignments").select("arm").eq("experiment_id", id).eq("visitor_id", visitor).eq("source", "real").maybeSingle();
  if (!a) return new NextResponse(null, { status: 204 });
  const beacon = await readBeacon(req);
  if (beacon.section < 0) return new NextResponse(null, { status: 204 });
  try {
    await recordEngagement(db, { experiment_id: id, visitor_id: visitor, arm: a.arm, source: "real", kind: "section", section: beacon.section, label: beacon.label });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  return new NextResponse(null, { status: 204 });
}
