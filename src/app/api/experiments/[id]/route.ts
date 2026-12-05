import { NextResponse } from "next/server";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";

/** Status for the UI poller and the CLI. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  const db = createServiceSupabase();
  const { data, error } = await db
    .from("experiments")
    .select("id, status, pending_step, error, title, icp_id, intended_action, current_revision_id, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let revision = null;
  if (data.current_revision_id) {
    const { data: rev } = await db
      .from("variant_revisions")
      .select("rev_no, content_hash, claim_check, functional_check")
      .eq("id", data.current_revision_id)
      .maybeSingle();
    if (rev) {
      revision = {
        rev_no: rev.rev_no,
        content_hash: rev.content_hash,
        claims_decision: rev.claim_check?.final ?? null,
        functional_check_passed: rev.functional_check?.passed ?? null,
      };
    }
  }
  return NextResponse.json({ ...data, revision });
}
