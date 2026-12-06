import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { contentHash } from "@/lib/hash";
import { applyChanges, type AppliedChange } from "@/lib/workflow/variant";

// "Subject to approval": a reviewer confirms (or removes) one pending claim, or all of them, in
// version B before approving. Confirming puts the text with the claim live in
// B; removing puts the safe text back. Either way B is re-rendered and
// re-hashed, so an earlier approval no longer matches and the approval covers
// exactly what was confirmed.
// One claim ({ index, use }) or every pending claim at once ({ all: true, use }).
const Body = z.union([
  z.object({ index: z.number().int().min(0), use: z.enum(["pending", "safe"]) }),
  z.object({ all: z.literal(true), use: z.enum(["pending", "safe"]) }),
]);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });

  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("status, current_revision_id, decision_rule").eq("id", id).maybeSingle();
  if (!exp) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (exp.status !== "awaiting_approval" || !exp.current_revision_id) {
    return NextResponse.json({ error: "Claims can only be confirmed while the new version is waiting for approval" }, { status: 409 });
  }
  const { data: rev } = await db.from("variant_revisions").select("id, changes").eq("id", exp.current_revision_id).single();
  const { data: snap } = await db.from("page_snapshots").select("html, sha256").eq("experiment_id", id).single();
  if (!rev || !snap) return NextResponse.json({ error: "Version not found" }, { status: 404 });

  const changes = [...(rev.changes as AppliedChange[])];
  const body = parsed.data;
  const indexes = "all" in body ? changes.flatMap((c, i) => (c.pending_after ? [i] : [])) : [body.index];
  if (!indexes.length || indexes.some((i) => !changes[i]?.pending_after)) {
    return NextResponse.json({ error: "That edit has no pending claim" }, { status: 400 });
  }
  const now = new Date().toISOString();
  for (const i of indexes) {
    const c = changes[i];
    changes[i] =
      body.use === "pending"
        ? { ...c, use_pending: true, confirmed_by: user.userId, confirmed_at: now }
        : { ...c, use_pending: false, confirmed_by: undefined, confirmed_at: undefined };
  }

  const variant_html = applyChanges(snap.html, changes);
  const content_hash = await contentHash({ baselineSha: snap.sha256, changes, decisionRule: exp.decision_rule });
  const { error } = await db.from("variant_revisions").update({ changes, variant_html, content_hash }).eq("id", rev.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, content_hash });
}
