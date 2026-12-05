// Shared-password sign-in, used when the app runs on Cloudflare D1 instead of
// Supabase (which brought its own auth). Everyone on the team signs in with
// APP_PASSWORD; the session is a cookie signed with SESSION_SECRET (HMAC-SHA256).
// Web Crypto only, so it runs in the Worker, in the Node proxy and in tests.

export const SESSION_COOKIE = "xp_session";
export const SESSION_DAYS = 14;

/** The single team identity (stands in for the shared Supabase user). */
export const TEAM_USER = { sub: "00000000-0000-4000-8000-000000007ea0", email: "team" } as const;

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let r = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) r |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return r === 0;
}

function secret(): string | null {
  return process.env.SESSION_SECRET || null;
}

/** Password sign-in is configured (both secrets are set). */
export function passwordAuthConfigured(): boolean {
  return !!process.env.APP_PASSWORD && !!secret();
}

export function checkPassword(given: string): boolean {
  const expected = process.env.APP_PASSWORD;
  return !!expected && safeEqual(given, expected);
}

/** A new session token: v1.<expiry ms>.<signature>. */
export async function createSession(now = Date.now()): Promise<string> {
  const s = secret();
  if (!s) throw new Error("SESSION_SECRET is not set");
  const body = `v1.${now + SESSION_DAYS * 86_400_000}`;
  return `${body}.${await hmac(s, body)}`;
}

/** True when the token is ours, untampered and unexpired. */
export async function readSession(token: string | undefined | null, now = Date.now()): Promise<boolean> {
  const s = secret();
  if (!s || !token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < now) return false;
  return safeEqual(parts[2], await hmac(s, `${parts[0]}.${parts[1]}`));
}

export const sessionCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_DAYS * 86_400,
};
