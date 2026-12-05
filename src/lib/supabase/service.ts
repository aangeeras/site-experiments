import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { backend } from "@/lib/backend";
import { localClient } from "@/lib/local-db";
import { d1Client } from "@/lib/d1-db";

/**
 * Service-role client. Bypasses RLS. Use only in API routes / server code.
 * In local mode (no Supabase keys) this is the PGlite-backed stand-in; on
 * Cloudflare without Supabase it is the D1-backed one.
 */
export function createServiceSupabase(): SupabaseClient {
  const b = backend();
  if (b === "local") return localClient() as unknown as SupabaseClient;
  if (b === "d1") return d1Client() as unknown as SupabaseClient;
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
