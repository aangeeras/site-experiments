import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isLocalMode } from "@/lib/local-mode";
import { localClient } from "@/lib/local-db";

/**
 * Service-role client. Bypasses RLS. Use only in API routes / server code.
 * In local mode (no Supabase keys) this is the PGlite-backed stand-in.
 */
export function createServiceSupabase(): SupabaseClient {
  if (isLocalMode()) return localClient() as unknown as SupabaseClient;
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
