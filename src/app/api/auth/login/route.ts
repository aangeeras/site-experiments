import { NextResponse } from "next/server";
import { backend } from "@/lib/backend";
import { checkPassword, createSession, passwordAuthConfigured, SESSION_COOKIE, sessionCookieOptions } from "@/lib/session";

// Shared-password sign-in for the Cloudflare D1 deployment. (With Supabase the
// login page signs in through Supabase Auth instead and never calls this.)
export async function POST(req: Request) {
  if (backend() !== "d1") return NextResponse.json({ error: "Password sign-in is not used here" }, { status: 404 });
  if (!passwordAuthConfigured()) {
    return NextResponse.json({ error: "Sign-in is not set up: APP_PASSWORD and SESSION_SECRET are required" }, { status: 503 });
  }
  const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (!checkPassword(password)) {
    // Slow down guessing.
    await new Promise((r) => setTimeout(r, 600));
    return NextResponse.json({ error: "Wrong password" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, await createSession(), sessionCookieOptions);
  return res;
}
