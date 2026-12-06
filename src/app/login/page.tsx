"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { Gateway } from "@/components/gateway";
import { BRAND_BUTTON } from "@/lib/utils";

// Every teammate signs in as the same Supabase user. The "email" here
// is just a lookup key — no emails are ever sent. Create this user once
// in Supabase dashboard → Authentication → Users → Add User (auto-confirm).
const SHARED_EMAIL = "team@site-experiments.local";
// Supabase keys are inlined at build time. Without them (the Cloudflare D1
// deployment) sign-in is the shared APP_PASSWORD via /api/auth/login.
const USES_SUPABASE_AUTH = !!process.env.NEXT_PUBLIC_SUPABASE_URL;

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setErr(null);

    let error: string | null = null;
    if (USES_SUPABASE_AUTH) {
      const supabase = createBrowserSupabase();
      const res = await supabase.auth.signInWithPassword({
        email: SHARED_EMAIL,
        password,
      });
      error = res.error?.message ?? null;
    } else {
      // Cloudflare D1 deployment: shared password, signed session cookie.
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    }

    if (error) {
      setErr(error);
      setBusy(false);
      return;
    }

    // Only allow same-origin paths — reject full URLs and
    // protocol-relative targets like "//evil.com".
    const rawNext =
      new URLSearchParams(window.location.search).get("next") ?? "/experiments";
    const next =
      rawNext.startsWith("/") && !rawNext.startsWith("//")
        ? rawNext
        : "/experiments";
    window.location.replace(next);
  }

  return (
    <div
      className="relative flex min-h-dvh items-center justify-center overflow-hidden px-6 py-12"
      // Sarvam's homepage hero: soft indigo glows on a near-white background.
      style={{
        background:
          "radial-gradient(ellipse 70% 55% at 50% 0%, #d2dff9 0%, transparent 70%), radial-gradient(ellipse 55% 60% at 12% 100%, #e8effc 0%, transparent 70%), radial-gradient(ellipse 55% 60% at 88% 100%, #e8effc 0%, transparent 70%), linear-gradient(180deg, #fafcff 0%, #fcfcfc 100%)",
      }}
    >
      {/* Sarvam's gateway motif, faint, rising from the bottom. */}
      <Gateway size={720} className="pointer-events-none absolute -bottom-[420px] left-1/2 -translate-x-1/2 opacity-40" />
      <div className="relative w-full max-w-lg">
        <div className="mb-8 space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[#4250d5]">
            <Gateway size={16} /> Aangeeras&apos;s submission for Sarvam
          </div>
          <h1 className="font-display text-5xl leading-[1.05] sm:text-6xl">
            Website improvement <span className="text-[#4250d5]">agent</span>
          </h1>
          <p className="max-w-md text-[15px] text-muted-foreground">
            Built for one page on sarvam.ai, the Lead Qualification use case under Voice Agents (sarvam.ai/voice-agents/lead-qualification). The agent runs a
            messaging teardown of that page against buyer research, rewrites it, checks every claim, and tests the new version against the current one.
          </p>
        </div>

        <div className="rounded-2xl border border-[#d2dff9] bg-white/80 p-8 shadow-[0_1px_2px_rgba(16,24,40,.04),0_20px_50px_-24px_rgba(66,80,213,.35)] backdrop-blur-xl">
          <h2 className="text-2xl">Enter the password</h2>
          <p className="mt-1 text-sm text-muted-foreground">You&apos;ll find it in the email.</p>

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            <Button type="submit" className={`w-full ${BRAND_BUTTON}`} disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
            {err ? <div className="text-sm text-destructive">{err}</div> : null}
          </form>
        </div>
      </div>
    </div>
  );
}
