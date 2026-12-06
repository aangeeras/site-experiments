import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createServiceSupabase } from "@/lib/supabase/service";
import { armFor, newVisitorId, VISITOR_COOKIE, type Arm } from "@/lib/workflow/assign";
import { ensureAssignment, recordEvent, renderArm, sandboxCsp } from "@/lib/workflow/sandbox";

// Public sandbox page for an experiment.
//  - active:      stable arm per visitor cookie, exposure recorded, CTA tracked
//  - rolled_out:  everyone sees the approved arm, nothing recorded
//  - anything else (including rejected): baseline only, nothing recorded
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  const db = createServiceSupabase();
  const { data: exp } = await db
    .from("experiments")
    .select("id, status, primary_cta_id, current_revision_id, rollout_arm, decision_rule")
    .eq("id", id)
    .maybeSingle();
  if (!exp) return new NextResponse("Not found", { status: 404 });
  const { data: snap } = await db.from("page_snapshots").select("html").eq("experiment_id", id).single();
  if (!snap) return new NextResponse("Not found", { status: 404 });

  const variantHtml = async () => {
    const { data: rev } = await db.from("variant_revisions").select("variant_html").eq("id", exp.current_revision_id).single();
    return (rev?.variant_html as string) ?? snap.html;
  };

  const nonce = crypto.randomUUID().replace(/-/g, "");
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "x-robots-tag": "noindex",
    "cache-control": "no-store",
    "content-security-policy": sandboxCsp(exp.status === "active" ? nonce : null),
    "referrer-policy": "no-referrer",
  };

  if (exp.status === "rolled_out") {
    const arm = (exp.rollout_arm as Arm) ?? "A";
    const html = arm === "B" ? await variantHtml() : snap.html;
    return new NextResponse(renderArm({ html, experimentId: id, primaryCtaId: null, arm, track: false }), { headers });
  }
  if (exp.status !== "active") {
    return new NextResponse(renderArm({ html: snap.html, experimentId: id, primaryCtaId: null, arm: "A", track: false }), {
      headers,
    });
  }

  const jar = await cookies();
  let visitor = jar.get(VISITOR_COOKIE)?.value;
  const isNew = !visitor || !/^[0-9a-f-]{36}$/i.test(visitor);
  if (isNew) visitor = newVisitorId();
  const arm = await ensureAssignment(db, {
    experiment_id: id,
    visitor_id: visitor!,
    arm: armFor(id, visitor!),
    source: "real",
  });
  await recordEvent(db, { experiment_id: id, visitor_id: visitor!, arm, type: "exposure", source: "real" });

  const html = arm === "B" ? await variantHtml() : snap.html;
  const res = new NextResponse(
    renderArm({
      html,
      experimentId: id,
      primaryCtaId: exp.primary_cta_id,
      arm,
      track: true,
      nonce,
      targets: (exp.decision_rule as { conversion_targets?: { platform?: string; sales?: string } } | null)?.conversion_targets,
    }),
    { headers }
  );
  if (isNew) {
    res.cookies.set(VISITOR_COOKIE, visitor!, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 60 * 60 * 24 * 90 });
  }
  return res;
}
