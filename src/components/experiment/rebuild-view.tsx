"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Flag, Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import type { Teardown } from "@/lib/workflow/teardown/schemas";

// Phase 2 of the teardown: the rebuilt page. Teardowns made before the rebuild
// existed have none and can get one on demand; a failed rebuild can be retried.
// Neither affects the A/B test, which runs from the teardown's fix #1.

export function RunButton({ experimentId, label, version = "B" }: { experimentId: string; label: string; version?: "B" | "C" }) {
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
            const res = await fetch(`/api/experiments/${experimentId}/rebuild?version=${version}`, { method: "POST" });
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
        {busy ? "Rebuilding (1–3 minutes)…" : label}
      </Button>
      {err && <p className="text-xs text-destructive">{err}</p>}
    </div>
  );
}

/** Step 3's rebuilt pages: version B (all industries, tested) and, when an industry was chosen, version C (a proposal). */
export function RebuildView({ t, experimentId }: { t: Teardown; experimentId: string }) {
  const c = t.rebuild_industry;
  const [tab, setTab] = useState<"B" | "C">("B");
  if (!c) return <RebuildCard r={t.rebuild} version="B" experimentId={experimentId} single />;
  const cName = c.industry?.name ?? "one industry";
  return (
    <div className="space-y-2">
      <div className="inline-flex rounded-md border border-border p-0.5 text-sm">
        <button type="button" onClick={() => setTab("B")} className={cn("rounded px-3 py-1", tab === "B" ? "bg-foreground text-background" : "hover:bg-muted")}>
          B · All industries <span className="opacity-70">(tested)</span>
        </button>
        <button type="button" onClick={() => setTab("C")} className={cn("rounded px-3 py-1", tab === "C" ? "bg-foreground text-background" : "hover:bg-muted")}>
          C · {cName} <span className="opacity-70">(proposal)</span>
        </button>
      </div>
      {tab === "B" ? <RebuildCard r={t.rebuild} version="B" experimentId={experimentId} /> : <RebuildCard r={c} version="C" experimentId={experimentId} />}
    </div>
  );
}

export function FlagList({ title, note, items }: { title: string; note: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium">
        {title} <span className="font-normal text-muted-foreground">({items.length})</span>
      </div>
      <p className="text-xs text-muted-foreground">{note}</p>
      <ul className="list-disc space-y-1 pl-5 text-xs">
        {items.map((f, i) => (
          <li key={i}>{f.replace(/^\[(NEEDS PROOF|NEEDS PRODUCT CONFIRMATION|CHECK):\s*/i, "").replace(/\]$/, "")}</li>
        ))}
      </ul>
    </div>
  );
}

const DECISION: Record<string, { label: string; cls: string }> = {
  keep: { label: "Keep", cls: "border-slate-400 text-slate-700" },
  rewrite: { label: "Rewrite", cls: "border-sky-500 text-sky-700" },
  repurpose: { label: "Repurpose", cls: "border-violet-500 text-violet-700" },
  cut: { label: "Cut", cls: "border-red-500 text-red-700" },
};

/** The rebuild's plan for the current page: one decision per section, then the sections to add (<page_plan>). */
export function PagePlan({ r, open = true }: { r: NonNullable<Teardown["rebuild"]> & { status: "ok" }; open?: boolean }) {
  const plan = r.page_plan ?? [];
  const adds = r.additions ?? [];
  if (!plan.length && !adds.length) return null;
  const count = (d: string) => plan.filter((p) => p.decision === d).length;
  return (
    <details className="rounded-lg border border-border" open={open}>
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">
        Page plan: {plan.length} sections today · keep {count("keep")}, rewrite {count("rewrite")}, repurpose {count("repurpose")}, cut {count("cut")}
        {adds.length > 0 && <> · add {adds.length}</>}
      </summary>
      <div className="overflow-x-auto border-t border-border">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-3 py-1.5 font-medium">Section</th>
              <th className="px-3 py-1.5 font-medium">Its job today</th>
              <th className="px-3 py-1.5 font-medium">Decision</th>
              <th className="px-3 py-1.5 font-medium">New job and place</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {plan.map((p, i) => {
              const d = DECISION[p.decision] ?? DECISION.rewrite;
              return (
                <tr key={i} className="align-top">
                  <td className="px-3 py-1.5 font-mono">{p.section}</td>
                  <td className="px-3 py-1.5">{p.job_today}</td>
                  <td className="px-3 py-1.5">
                    <span className={cn("rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase", d.cls)}>{d.label}</span>
                  </td>
                  <td className="px-3 py-1.5">
                    {p.decision === "cut" ? <span className="text-muted-foreground">{p.note || "Removed"}</span> : [p.new_job, p.position, p.note].filter(Boolean).join(" · ")}
                  </td>
                </tr>
              );
            })}
            {adds.map((a, i) => (
              <tr key={`a${i}`} className="align-top">
                <td className="px-3 py-1.5 font-mono">new</td>
                <td className="px-3 py-1.5 text-muted-foreground">(missing today)</td>
                <td className="px-3 py-1.5">
                  <span className="rounded border border-emerald-500 px-1.5 py-0.5 text-[10px] font-medium uppercase text-emerald-700">Add</span>
                </td>
                <td className="px-3 py-1.5">
                  {a.slot}
                  {a.after && <> · after {a.after}</>}
                  {a.layout_from && <span className="text-muted-foreground"> · layout of {a.layout_from}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function RebuildCard({ r, version, experimentId, single }: { r: Teardown["rebuild"]; version: "B" | "C"; experimentId: string; single?: boolean }) {
  if (!r) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
        <span className="text-muted-foreground">This teardown was made before the rebuilt page was added.</span>
        <RunButton experimentId={experimentId} label="Rebuild this page" version={version} />
      </div>
    );
  }
  if (r.status === "failed") {
    return (
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        <span className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            Version {version} didn&apos;t complete: <span className="text-muted-foreground">{r.error}</span>. The teardown and the A/B test are not affected.
          </span>
        </span>
        <RunButton experimentId={experimentId} label={`Retry version ${version}`} version={version} />
      </div>
    );
  }
  const cta = r.cta_plan;
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xl">
          {single ? "Rebuilt page" : version === "B" ? "Version B: all industries" : `Version C: ${r.industry?.name ?? "one industry"}`}
          {version === "C" && <span className="ml-2 rounded border border-amber-500/60 px-1.5 py-0.5 align-middle text-[10px] uppercase text-amber-700">proposal · not tested</span>}
        </h3>
        <span className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
      </div>
      <p className="whitespace-pre-line text-sm">{r.summary}</p>
      {(r.audience || r.hypothesis || cta) && (
        <dl className="grid gap-1 rounded-md bg-muted/40 p-3 text-sm">
          {r.audience && (
            <div>
              <dt className="inline font-medium">For: </dt>
              <dd className="inline">{r.audience}</dd>
            </div>
          )}
          {r.hypothesis && (
            <div>
              <dt className="inline font-medium">Hypothesis: </dt>
              <dd className="inline">{r.hypothesis}</dd>
            </div>
          )}
          {cta && (
            <div>
              <dt className="inline font-medium">Buttons: </dt>
              <dd className="inline">
                leads with <b>{cta.lead === "sales" ? "Talk to sales" : "Build an agent"}</b>
                {cta.platform_label && <> · platform: “{cta.platform_label}”</>}
                {cta.sales_label && <> · sales: “{cta.sales_label}”</>}
                {cta.placement && <span className="text-muted-foreground"> · {cta.placement}</span>}
              </dd>
            </div>
          )}
        </dl>
      )}

      <PagePlan r={r} />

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

      {r.open_flags.length + r.auto_flags.length > 0 && (
        <details className="rounded-lg border border-amber-500/40" open>
          <summary className="flex cursor-pointer select-none items-center gap-2 px-3 py-2 text-sm font-medium">
            <Flag className="h-3.5 w-3.5 text-amber-600" /> Subject to approval: {r.open_flags.length + r.auto_flags.length} claims to check before launch
          </summary>
          <div className="space-y-3 border-t border-border p-3">
            <p className="text-xs">
              The copy above uses these claims, but your current page doesn&apos;t back them yet. Each is either confirmed by your team (then it can go live) or removed. In
              the A/B test, version B goes live with the safe wording unless you confirm a claim in step 4.
            </p>
            <FlagList title="Needs proof (the agent asked)" note="The agent knew these need a number, a source or product confirmation." items={r.open_flags} />
            <FlagList
              title="Not on your current page (found by the automatic check)"
              note="Numbers, certifications or superlatives in the copy that the current page doesn't contain and the agent didn't flag. Confirm or remove each."
              items={r.auto_flags}
            />
          </div>
        </details>
      )}

      <div className="flex justify-end">
        <RunButton experimentId={experimentId} label={`Rebuild version ${version} again`} version={version} />
      </div>
    </div>
  );
}
