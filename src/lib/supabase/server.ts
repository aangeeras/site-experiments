import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { isLocalMode } from "@/lib/local-mode";

export async function createServerSupabase(): Promise<SupabaseClient> {
  if (isLocalMode()) {
    const { localClient } = await import("@/lib/local-db");
    return localClient() as unknown as SupabaseClient;
  }
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(all) {
          try {
            all.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component — mutations are applied by the proxy.
          }
        },
      },
    }
  );
}
