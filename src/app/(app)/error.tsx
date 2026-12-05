"use client";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

// Error page for every (app) route. Without it a single failed render, often a
// transient one during the experiment page's 2.5 s auto-refresh (a dropped D1
// connection, a Worker resource limit), replaced the whole app with Next's
// blank "This page couldn't load". Here a glitch retries itself a couple of
// times, and a real failure shows its error ID, which matches the exception
// in the Worker's logs (Cloudflare → Workers → site-experiments → Observability).

const AUTO_RETRIES = 2;
const KEY = "xp_error_retries";

function retriesSoFar(): number {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { path: string; n: number; at: number } | null;
    // Count only recent retries on this page.
    return v && v.path === location.pathname && Date.now() - v.at < 60_000 ? v.n : 0;
  } catch {
    return 0;
  }
}

function noteRetry(n: number) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ path: location.pathname, n, at: Date.now() }));
  } catch {}
}

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);

  function retry() {
    setRetrying(true);
    // Re-fetch the server data and re-render (reset alone only re-renders the client).
    startTransition(() => {
      router.refresh();
      reset();
    });
  }

  useEffect(() => {
    console.error(error);
    const n = retriesSoFar();
    if (n >= AUTO_RETRIES) return;
    const t = setTimeout(() => {
      noteRetry(n + 1);
      retry();
    }, 1500 * (n + 1));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  const autoRetrying = typeof window !== "undefined" && retriesSoFar() < AUTO_RETRIES;

  return (
    <div className="mx-auto max-w-xl space-y-4 py-16">
      <AlertTriangle className="h-8 w-8" />
      <h1 className="text-3xl">Something went wrong on this page</h1>
      <p className="text-sm text-muted-foreground">
        {autoRetrying || retrying
          ? "Trying again…"
          : "It didn't come back after a retry. Your experiment is saved; try again, or go back to the list."}
      </p>
      {(error.digest || error.message) && (
        <p className="rounded-md border border-border bg-muted px-3 py-2 font-mono text-xs break-all">
          {error.digest ? `Error ID ${error.digest}` : error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          onClick={() => {
            noteRetry(AUTO_RETRIES);
            retry();
          }}
          disabled={retrying}
        >
          Try again
        </Button>
        <Button variant="outline" onClick={() => router.push("/experiments")}>
          All experiments
        </Button>
      </div>
    </div>
  );
}
