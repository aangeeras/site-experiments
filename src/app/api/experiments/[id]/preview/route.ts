import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { renderArm, sandboxCsp } from "@/lib/workflow/sandbox";

/** Reviewer preview of either arm. Signed-in only, never tracked, labelled. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const arm = url.searchParams.get("arm") === "B" ? "B" : "A";
  const revisionId = url.searchParams.get("rev");
  // Blocks to outline (the variant's changes), e.g. hl=b5,b12.
  const highlight = (url.searchParams.get("hl") ?? "").split(",").filter((b) => /^b\d+$/.test(b)).slice(0, 40);
  const db = createServiceSupabase();
  const { data: snap } = await db.from("page_snapshots").select("html").eq("experiment_id", id).maybeSingle();
  if (!snap) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let html = snap.html as string;
  if (arm === "B") {
    const { data: exp } = await db.from("experiments").select("current_revision_id").eq("id", id).single();
    const rid = revisionId || exp?.current_revision_id;
    if (!rid) return NextResponse.json({ error: "No variant yet" }, { status: 404 });
    const { data: rev } = await db.from("variant_revisions").select("variant_html").eq("id", rid).eq("experiment_id", id).maybeSingle();
    if (!rev) return NextResponse.json({ error: "Revision not found" }, { status: 404 });
    html = rev.variant_html;
  }
  const out = renderArm({ html, experimentId: id, primaryCtaId: null, arm, track: false, label: `PREVIEW · ${arm === "A" ? "A · original page" : "B · new version"} · not tracked`, highlight });
  return new NextResponse(out, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": sandboxCsp(null),
      "x-robots-tag": "noindex",
    },
  });
}
