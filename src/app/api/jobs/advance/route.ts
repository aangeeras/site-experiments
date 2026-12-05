import { NextResponse } from "next/server";
import { requireWorkflowSecret } from "@/lib/auth";
import { advanceOnce } from "@/lib/workflow/steps";
import { kick } from "@/lib/workflow/driver";

// Called by the Cloudflare Queue consumer (worker/custom-worker.ts): run one
// step, then enqueue the next if there is one. On Railway the in-process
// driver calls advanceOnce directly and this route is unused.
export async function POST(req: Request) {
  const denied = requireWorkflowSecret(req);
  if (denied) return denied;
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  const more = await advanceOnce(id);
  if (more) await kick(id);
  return NextResponse.json({ ok: true, more });
}
