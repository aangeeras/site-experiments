import { NextResponse } from "next/server";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { loadReport } from "@/lib/workflow/report";
import { exportMarkdown } from "@/lib/workflow/export";

/** "Download report": the whole experiment page as one Markdown file. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  const db = createServiceSupabase();
  try {
    const report = await loadReport(db, id);
    const { data: exp } = await db.from("experiments").select("*").eq("id", id).single();
    const { data: snap } = await db.from("page_snapshots").select("source_note").eq("experiment_id", id).maybeSingle();
    const { data: rev } = exp?.current_revision_id
      ? await db.from("variant_revisions").select("changes, projection").eq("id", exp.current_revision_id).maybeSingle()
      : { data: null };
    const { data: approvals } = await db.from("approvals").select("*").eq("experiment_id", id).order("created_at", { ascending: true });
    const md = exportMarkdown({ report, exp, snap, rev, approvals: approvals ?? [] });
    return new NextResponse(md, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="experiment-${id.slice(0, 8)}.md"`,
      },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 404 });
  }
}
