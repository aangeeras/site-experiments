import { NextResponse } from "next/server";
import { requireWorkflowSecret } from "@/lib/auth";
import { sweep } from "@/lib/workflow/driver";

/** Re-kicks stalled steps. Cloudflare: cron trigger. Railway: instrumentation.ts timer. */
export async function POST(req: Request) {
  const denied = requireWorkflowSecret(req);
  if (denied) return denied;
  const kicked = await sweep();
  return NextResponse.json({ ok: true, kicked });
}
