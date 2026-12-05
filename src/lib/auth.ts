import "server-only";
import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";

export type Caller = { kind: "user"; userId: string } | { kind: "token" };

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : null;
}

/** Signed-in team member (cookie session). Required for every human decision. */
export async function requireUser(): Promise<{ userId: string } | NextResponse> {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (!sub) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  return { userId: String(sub) };
}

/** A signed-in user OR the CLI's WORKFLOW_API_TOKEN. The token can start and
 *  read workflows but can never approve, reject or roll out. */
export async function requireUserOrToken(req: Request): Promise<Caller | NextResponse> {
  const token = bearer(req);
  const expected = process.env.WORKFLOW_API_TOKEN;
  if (token && expected && timingSafeEqual(token, expected)) return { kind: "token" };
  const u = await requireUser();
  if (u instanceof NextResponse) return u;
  return { kind: "user", userId: u.userId };
}

/** Internal job endpoints (queue consumer / cron). */
export function requireWorkflowSecret(req: Request): NextResponse | null {
  const token = bearer(req);
  const expected = process.env.WORKFLOW_SECRET;
  if (!expected || !token || !timingSafeEqual(token, expected)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return null;
}
