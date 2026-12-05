import { isLocalMode } from "./local-mode";

/**
 * Which database (and sign-in) the app uses:
 *  - local:    embedded PGlite, one local user, no login (laptop, no keys)
 *  - supabase: Supabase Postgres + Supabase Auth (Railway, or Workers with Supabase keys)
 *  - d1:       Cloudflare D1 + shared-password sign-in (Workers without Supabase keys)
 */
export type Backend = "local" | "supabase" | "d1";

export function backend(): Backend {
  if (isLocalMode()) return "local";
  if (process.env.DB_BACKEND === "d1") return "d1";
  if (process.env.DB_BACKEND === "supabase") return "supabase";
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) return "supabase";
  return process.env.DEPLOY_TARGET === "cloudflare" ? "d1" : "supabase";
}
