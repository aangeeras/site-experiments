import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { renderArm, sandboxCsp } from "@/lib/workflow/sandbox";
import { rebuildToHtml } from "@/lib/workflow/rebuild-page";
import { applyChanges } from "@/lib/workflow/variant";
import type { Teardown } from "@/lib/workflow/teardown/schemas";

/** Reviewer preview of either arm. Signed-in only, never tracked, labelled. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  const url = new URL(req.url);
  // Only the scroll-together script may run in a preview (see renderArm).
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const armParam = url.searchParams.get("arm");
  // Version C is a proposal, previewed but never tested: its copy carried into
  // the live page (like B), or, for older experiments, a plain page of its copy.
  if (armParam === "C") {
    const db0 = createServiceSupabase();
    const { data: e } = await db0.from("experiments").select("assessment").eq("id", id).maybeSingle();
    const rc = (e?.assessment as Teardown | null)?.rebuild_industry;
    if (rc?.status !== "ok") return NextResponse.json({ error: "No version C for this experiment" }, { status: 404 });
    const name = rc.industry?.name ?? "one industry";
    const headers = { "content-type": "text/html; charset=utf-8", "content-security-policy": sandboxCsp(nonce), "x-robots-tag": "noindex" };
    if (rc.page && "changes" in rc.page) {
      const { data: s0 } = await db0.from("page_snapshots").select("html").eq("experiment_id", id).maybeSingle();
      if (s0) {
        const cHtml = applyChanges(s0.html as string, rc.page.changes);
        const cHl = rc.page.changes.map((c) => (c.added_id ?? c.block_id)).filter((b) => /^b\d+$/.test(b));
        return new NextResponse(
          renderArm({ html: cHtml, experimentId: id, primaryCtaId: null, arm: "C", track: false, label: `PREVIEW · After v2 · ${name} · proposal, not tested`, highlight: cHl, nonce }),
          { headers }
        );
      }
    }
    const html = rebuildToHtml(rc, `Version C: ${name}`, `PROPOSAL · version C · ${name} · not in the live test · copy only, not designed`);
    return new NextResponse(html, { headers });
  }
  const arm = armParam === "B" ? "B" : "A";
  const revisionId = url.searchParams.get("rev");
  // Blocks to outline (the variant's changes), e.g. hl=b5,b12.
  const highlight = (url.searchParams.get("hl") ?? "").split(",").filter((b) => /^b\d+$/.test(b)).slice(0, 150);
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
  const out = renderArm({ html, experimentId: id, primaryCtaId: null, arm, track: false, label: `PREVIEW · ${arm === "A" ? "Before · your page today" : "After v1 · the version we test"} · not tracked`, highlight, nonce });
  return new NextResponse(out, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": sandboxCsp(nonce),
      "x-robots-tag": "noindex",
    },
  });
}
