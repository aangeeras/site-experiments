import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { kick } from "@/lib/workflow/driver";

// Every human checkpoint goes through here, and only a signed-in user (never
// the CLI token) can call it. Approvals are bound to the exact content hash the
// reviewer saw; the database re-checks that hash before activating.

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), content_hash: z.string().length(64), note: z.string().max(2000).optional() }),
  z.object({ action: z.literal("reject"), content_hash: z.string().length(64), note: z.string().max(2000).optional() }),
  z.object({ action: z.literal("revise"), content_hash: z.string().length(64), note: z.string().min(3).max(2000) }),
  z.object({ action: z.literal("stop") }),
  z.object({ action: z.literal("request_rollout") }),
  z.object({
    action: z.literal("approve_rollout"),
    content_hash: z.string().length(64),
    arm: z.enum(["A", "B"]),
    note: z.string().max(2000).optional(),
  }),
  z.object({ action: z.literal("reject_rollout"), content_hash: z.string().length(64), note: z.string().max(2000).optional() }),
]);

function err(message: string, status = 409) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user instanceof NextResponse) return user;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return err(parsed.error.message, 400);
  const body = parsed.data;

  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("*").eq("id", id).maybeSingle();
  if (!exp) return err("Not found", 404);
  const { data: rev } = exp.current_revision_id
    ? await db.from("variant_revisions").select("id, content_hash, functional_check").eq("id", exp.current_revision_id).single()
    : { data: null };

  const now = new Date().toISOString();
  const setStatus = async (from: string[], patch: Record<string, unknown>) => {
    const { data, error } = await db
      .from("experiments")
      .update({ ...patch, updated_at: now })
      .eq("id", id)
      .in("status", from)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    return !!data;
  };
  const record = (kind: "activate" | "rollout", decision: string, hash: string, note?: string) =>
    db.from("approvals").insert({
      experiment_id: id,
      revision_id: rev!.id,
      kind,
      content_hash: hash,
      decision,
      approver: user.userId,
      note: note ?? null,
    });

  try {
    switch (body.action) {
      case "approve":
      case "reject":
      case "revise": {
        if (exp.status !== "awaiting_approval" || !rev) return err(`Experiment is ${exp.status}, not awaiting approval`);
        // Stale page guard: the reviewer must be looking at the current revision.
        if (body.content_hash !== rev.content_hash) {
          return err("This revision changed since you loaded it. Reload and review the current version.");
        }
        if (body.action === "approve") {
          // Don't record an approval the database will refuse to act on.
          if (!(rev.functional_check as { passed?: boolean } | null)?.passed) {
            return err("The functional check has not passed for this revision. Request a revision instead.");
          }
          const { error } = await record("activate", "approved", rev.content_hash, body.note);
          if (error) throw new Error(error.message);
          const { error: aErr } = await db.rpc("activate_experiment", { p_experiment_id: id });
          if (aErr) return err(`Activation refused: ${aErr.message}`);
          return NextResponse.json({ ok: true, status: "active" });
        }
        if (body.action === "reject") {
          const { error } = await record("activate", "rejected", rev.content_hash, body.note);
          if (error) throw new Error(error.message);
          await setStatus(["awaiting_approval"], { status: "rejected" });
          return NextResponse.json({ ok: true, status: "rejected" });
        }
        // revise: record the request; the generate step reads the note as feedback
        const { error } = await record("activate", "revision_requested", rev.content_hash, body.note);
        if (error) throw new Error(error.message);
        await setStatus(["awaiting_approval"], { status: "generating", pending_step: "generate", lease_until: null, attempts: 0 });
        await kick(id);
        return NextResponse.json({ ok: true, status: "generating" });
      }
      case "stop": {
        if (!(await setStatus(["active"], { status: "completed" }))) return err(`Experiment is ${exp.status}, not active`);
        return NextResponse.json({ ok: true, status: "completed" });
      }
      case "request_rollout": {
        if (!(await setStatus(["completed"], { status: "rollout_pending" }))) return err(`Experiment is ${exp.status}, not completed`);
        return NextResponse.json({ ok: true, status: "rollout_pending" });
      }
      case "approve_rollout":
      case "reject_rollout": {
        if (exp.status !== "rollout_pending" || !rev) return err(`Experiment is ${exp.status}, not rollout_pending`);
        if (body.content_hash !== rev.content_hash) return err("Revision changed; reload.");
        if (body.action === "reject_rollout") {
          const { error } = await record("rollout", "rejected", rev.content_hash, body.note);
          if (error) throw new Error(error.message);
          await setStatus(["rollout_pending"], { status: "rollout_rejected" });
          return NextResponse.json({ ok: true, status: "rollout_rejected" });
        }
        const { error } = await record("rollout", "approved", `${rev.content_hash}:${body.arm}`, body.note);
        if (error) throw new Error(error.message);
        const { error: rErr } = await db.rpc("rollout_experiment", { p_experiment_id: id, p_arm: body.arm });
        if (rErr) return err(`Rollout refused: ${rErr.message}`);
        return NextResponse.json({ ok: true, status: "rolled_out", arm: body.arm });
      }
    }
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e), 500);
  }
}
