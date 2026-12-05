"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createBrowserSupabase } from "@/lib/supabase/browser";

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
    <div className="flex min-h-dvh items-center justify-center px-6 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 space-y-3">
          <h1 className="font-display text-5xl sm:text-6xl leading-none">
            site-
            <span className="text-primary">experiments</span>
          </h1>
          <p className="text-sm text-muted-foreground max-w-sm">
            Rate a page for your ICP, test an approved variant, and publish
            labelled findings.
          </p>
        </div>

        {/* Password-only sign-in */}
        <div>
          <div className="rounded-xl border border-border bg-card/60 p-8 backdrop-blur-xl">
            <h2 className="text-2xl">Enter password</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Shared access — ask a teammate for the password.
            </p>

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
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </Button>
              {err ? (
                <div className="text-sm text-destructive">{err}</div>
              ) : null}
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
