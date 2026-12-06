"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Flag, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Teardown } from "@/lib/workflow/teardown/schemas";

// Phase 2 of the teardown: the rebuilt page. Teardowns made before the rebuild
// existed have none and can get one on demand; a failed rebuild can be retried.
// Neither affects the A/B test, which runs from the teardown's fix #1.

function RunButton({ experimentId, label }: { experimentId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            const res = await fetch(`/api/experiments/${experimentId}/rebuild`, { method: "POST" });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
            router.refresh();
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        {busy ? "Rebuilding the page (1–3 minutes)…" : label}
      </Button>
      {err && <p className="text-xs text-destructive">{err}</p>}
    </div>
  );
}

export function RebuildView({ t, experimentId }: { t: Teardown; experimentId: string }) {
  const r = t.rebuild;
  if (!r) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
        <span className="text-muted-foreground">This teardown was made before the rebuilt page was added.</span>
        <RunButton experimentId={experimentId} label="Rebuild this page" />
      </div>
    );
  }
  if (r.status === "failed") {
    return (
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        <span className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            The rebuilt page didn&apos;t complete: <span className="text-muted-foreground">{r.error}</span>. The teardown and the A/B test are not affected.
          </span>
        </span>
        <RunButton experimentId={experimentId} label="Retry the rebuild" />
      </div>
    );
  }
  const flags = [...r.open_flags, ...r.auto_flags];
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xl">Rebuilt page</h3>
        <span className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
      </div>
      <p className="whitespace-pre-line text-sm">{r.summary}</p>

      <div className="rounded-md bg-muted/60 p-3">
        <div className="text-xs text-muted-foreground">Hero · UVP score {r.hero.score}/50</div>
        <div className="mt-1 text-lg leading-snug">{r.hero.headline}</div>
        {r.hero.subhead && <div className="text-sm text-muted-foreground">{r.hero.subhead}</div>}
      </div>

      {r.hero_alternatives.length > 0 && (
        <div className="space-y-1 text-sm">
          <div className="text-xs font-medium text-muted-foreground">Alternatives to test</div>
          {r.hero_alternatives.map((h, i) => (
            <div key={i} className="rounded-md border border-border px-3 py-2">
              <div>
                <b>{h.headline}</b> <span className="text-xs text-muted-foreground">· {h.score}/50</span>
              </div>
              {h.subhead && <div className="text-xs text-muted-foreground">{h.subhead}</div>}
              {h.hypothesis && <div className="mt-1 text-xs">{h.hypothesis}</div>}
            </div>
          ))}
        </div>
      )}

      <details className="rounded-lg border border-border">
        <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">The full page: {r.sections.length} sections, ready for design</summary>
        <div className="space-y-4 border-t border-border p-3">
          {r.sections.map((s, i) => (
            <div key={i}>
              <div className="text-sm font-medium">{s.name}</div>
              <div className="mt-1 whitespace-pre-line rounded-md bg-muted/40 p-2 text-sm">{s.copy}</div>
              {s.notes && <div className="mt-1 text-xs text-muted-foreground">Why: {s.notes}</div>}
            </div>
          ))}
          {r.after_click && (
            <div className="text-sm">
              <span className="font-medium">After the click:</span> {r.after_click}
            </div>
          )}
        </div>
      </details>

      {flags.length > 0 && (
        <details className="rounded-lg border border-amber-500/40" open>
          <summary className="flex cursor-pointer select-none items-center gap-2 px-3 py-2 text-sm font-medium">
            <Flag className="h-3.5 w-3.5 text-amber-600" /> Open flags: {flags.length} to check before launch
          </summary>
          <ul className="list-disc space-y-1 border-t border-border py-2 pl-8 pr-3 text-xs">
            {flags.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex justify-end">
        <RunButton experimentId={experimentId} label="Rebuild again" />
      </div>
    </div>
  );
}
