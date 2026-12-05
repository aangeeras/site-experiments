import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { createServerSupabase } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { disabledProviders } from "@/lib/llm";
import { isLocalMode } from "@/lib/local-mode";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createServerSupabase();
  // getClaims() verifies the JWT locally (no Auth-server round-trip); see proxy.ts.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;

  if (!claims) {
    redirect("/login");
  }

  const jevLive = process.env.JEV_MODE !== "mock";
  return (
    <div className="flex min-h-dvh">
      <AppSidebar
        email={typeof claims.email === "string" ? claims.email : ""}
        model={
          disabledProviders().groq ? `OpenRouter · ${env.openrouterModel} (Groq unavailable: account error)` : env.primaryModelLabel
        }
      />
      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex h-14 items-center justify-between border-b border-border/60 bg-background/40 px-6 backdrop-blur-xl">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            Website improvement workflow
            {isLocalMode() && (
              <span
                className="rounded-full border border-sky-500/50 px-2 py-0.5 text-[11px] font-mono text-sky-500"
                title="No Supabase keys: data is stored in .local-db on this machine, and there is no login."
              >
                local mode
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-mono ${
                jevLive ? "border-emerald-500/40 text-emerald-500" : "border-amber-500/50 text-amber-500"
              }`}
              title="Jev decision audits"
            >
              Jev: {jevLive ? "live" : "MOCK"}
            </span>
            <ThemeToggle />
          </div>
        </header>
        <main className="flex-1 px-4 sm:px-6 py-8 min-w-0">{children}</main>
      </div>
    </div>
  );
}
