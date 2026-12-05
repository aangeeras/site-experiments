// Local mode: no Supabase keys → an embedded Postgres (PGlite) on disk and a
// single local user with no login. For trying the full flow on a laptop.
// Never used when Supabase is configured, on Cloudflare, or in production
// unless LOCAL_MODE=1 is set explicitly.

export const LOCAL_USER = {
  sub: "00000000-0000-4000-8000-00000000c0de",
  email: "local@localhost",
};

export function isLocalMode(): boolean {
  if (process.env.LOCAL_MODE === "1") return true;
  if (process.env.LOCAL_MODE === "0") return false;
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) return false;
  if (process.env.DEPLOY_TARGET === "cloudflare") return false;
  return process.env.NODE_ENV !== "production";
}
