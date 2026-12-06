"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Monitor, Smartphone, X } from "lucide-react";
import { SELECTABLE, SELECTED, cn } from "@/lib/utils";
import { ChangeList, PagePanel, PlanNotes, opLabel } from "./variant-review";
import { cleanCopy } from "@/lib/workflow/copy-clean";
import { FlagList, PagePlan, RunButton } from "./rebuild-view";

// Step 4, "Before and after": your page today next to the two new versions.
// After v1 (for all industries) is the version the A/B test runs; After v2 (for
// the chosen persona) is a proposal. Scores first, then each version's promise
// (UVP) and hypothesis, the pages side by side, what changed, and the details
// in dropdowns.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Block = { id: string; kind: string; text: string; level?: number };
type Ver = "v1" | "v2";
type View = "side" | "before" | "after";

const PILLARS = ["Motivation", "Value", "Anxiety", "CTA"];
const SUMMARY_MAX = 4;
const pctText = (x: number | null | undefined) => (x == null ? "N/A" : `${Math.round(x * 10) / 10}%`);

/** The text a change puts live (the claim's wording only once it's confirmed). */
const live = (c: Any) => (c.use_pending && c.pending_after ? c.pending_after : c.after);

/** A version's hero as it reads on the page: the edits to the page's first heading and the paragraph under it. */
function heroOnPage(changes: Any[], blocks: Block[], fallback: { headline: string; subhead?: string }) {
  const h = blocks.findIndex((b) => b.kind === "heading");
  const sub = blocks.slice(h + 1).find((b) => b.kind === "paragraph");
  const edit = (id?: string) => changes.find((c) => c.block_id === id && c.op === "rewrite");
  const head = edit(blocks[h]?.id);
  const para = edit(sub?.id);
  return { headline: head ? live(head) : fallback.headline, subhead: para ? live(para) : (fallback.subhead ?? "") };
}

function ScoreCard({
  title,
  sub,
  badge,
  score,
  delta,
  pillars,
  base,
  active,
  onClick,
}: {
  title: string;
  sub: string;
  badge?: React.ReactNode;
  score: number | null;
  delta?: number | null;
  pillars: Record<string, number | null>;
  base?: Record<string, number | null>;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={cn("rounded-xl border p-3 text-left", onClick ? SELECTABLE : "bg-white shadow-sm", active ? SELECTED : "border-border")}
    >
      <div className="font-semibold">{title}</div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {sub} {badge}
      </div>
      <div className="mt-1 text-3xl tabular-nums">
        {score == null ? "…" : `${pctText(score)}`}
        {delta != null && <span className={cn("ml-2 text-sm", delta >= 0 ? "text-emerald-700" : "text-red-700")}>{`${delta >= 0 ? "+" : ""}${Math.round(delta * 10) / 10}`}</span>}
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1 text-[11px] text-muted-foreground">
        {PILLARS.map((p) => {
          const v = pillars[p];
          const b = base?.[p];
          const d = v != null && b != null ? v - b : 0;
          return (
            <div key={p}>
              {p}
              <div className={cn("text-xs font-semibold", !base ? "text-foreground" : d > 2 ? "text-emerald-700" : d < -2 ? "text-red-700" : "text-foreground")}>
                {pctText(v)} {base && d > 2 ? "↑" : base && d < -2 ? "↓" : ""}
              </div>
            </div>
          );
        })}
      </div>
    </button>
  );
}

const Badge = ({ tone, children }: { tone: "test" | "proposal"; children: React.ReactNode }) => (
  <span
    className={cn(
      "rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
      tone === "test" ? "border-sky-400 bg-sky-50 text-sky-700" : "border-amber-500 text-amber-700"
    )}
  >
    {children}
  </span>
);

function Fold({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <details className="rounded-lg border border-border">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">{title}</summary>
      <div className="border-t border-border p-3">{children}</div>
    </details>
  );
}

export function BeforeAfter({ exp, rev, blocks }: { exp: Any; rev: Any; blocks: Block[] }) {
  const t = exp.assessment;
  const r1 = t?.rebuild?.status === "ok" ? t.rebuild : null;
  const r2 = t?.rebuild_industry?.status === "ok" ? t.rebuild_industry : null;
  const persona: string = t?.rebuild_industry?.industry?.name ?? "your chosen persona";
  const v2Changes: Any[] = r2?.page && "changes" in r2.page ? r2.page.changes : [];
  const v1Changes: Any[] = rev.changes ?? [];

  const [ver, setVer] = useState<Ver>("v1");
  const [view, setView] = useState<View>("side");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [sync, setSync] = useState(true);
  const [anchor, setAnchor] = useState<number | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const frames = useRef<{ before: HTMLIFrameElement | null; after: HTMLIFrameElement | null }>({ before: null, after: null });

  const v2 = ver === "v2" && !!r2;
  const r = v2 ? r2 : r1;
  const changes = v2 ? v2Changes : v1Changes;
  const name = v2 ? "After v2" : "After v1";
  const pending = v1Changes.filter((c) => c.pending_after);
  const confirmed = pending.filter((c) => c.use_pending).length;

  // Scores: the teardown of today's page, and both new versions re-scored with the same checklist.
  const basePillars: Record<string, number | null> = Object.fromEntries((t?.rollup?.by_pillar ?? []).map((p: Any) => [p.pillar, p.pct]));
  const projPillars = (p: Any): Record<string, number | null> => Object.fromEntries(Object.entries(p?.by_pillar ?? {}).map(([k, v]: [string, Any]) => [k, v.variant]));
  const p1 = rev?.projection?.variant_pct !== undefined ? rev.projection : null;
  const p2 = r2?.projection?.variant_pct !== undefined ? r2.projection : null;
  const drops = p1 ? PILLARS.filter((k) => basePillars[k] != null && projPillars(p1)[k] != null && (projPillars(p1)[k] as number) < (basePillars[k] as number) - 2) : [];

  const hero = r ? heroOnPage(changes, blocks, r.hero) : null;
  // What changes, outlined in both windows: in Before (red, dashed) the places the shown version changes.
  const hl = v1Changes.map((c) => c.added_id ?? c.block_id).join(",");
  const hlShown = changes.map((c) => c.added_id ?? c.block_id).join(",");
  const at = (n: number | null) => (n ? `#xp-chg-${n}` : "");
  const beforeSrc = `/api/experiments/${exp.id}/preview?arm=A&rev=${rev.id}&hl=${hlShown}${at(anchor)}`;
  const afterSrc = v2 ? `/api/experiments/${exp.id}/preview?arm=C${at(anchor)}` : `/api/experiments/${exp.id}/preview?arm=B&rev=${rev.id}&hl=${hl}${at(anchor)}`;

  // Scroll together: what one page reports is sent to the other. A report that
  // only echoes the position just sent to that page is ignored, so the two never
  // bounce off each other.
  const sent = useRef<{ before: number; after: number }>({ before: -1, after: -1 });
  const follow = useCallback(
    (from: "before" | "after") => (ratio: number) => {
      if (!sync || Math.abs(ratio - sent.current[from]) < 0.004) return;
      const to = from === "before" ? "after" : "before";
      sent.current[to] = ratio;
      frames.current[to]?.contentWindow?.postMessage({ xp: "scrollTo", r: ratio }, "*");
    },
    [sync]
  );
  const onBefore = useMemo(() => follow("before"), [follow]);
  const onAfter = useMemo(() => follow("after"), [follow]);

  function show(n: number) {
    setAnchor(n);
    if (view === "before") setView("side");
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const wrong: string[] = (t?.synthesis?.top_fixes ?? []).slice(0, SUMMARY_MAX).map((f: Any) => f.problem);
  const done: string[] = changes.map((c, i) => cleanCopy(c.rationale ?? "") || opLabel(c) || `Change ${i + 1}`);
  const plan = r?.page_plan ?? [];

  const viewBtn = (label: string, active: boolean, onClick: () => void, disabled = false) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn("border-l border-border px-3 py-1.5 text-sm font-medium first:border-l-0 disabled:opacity-40", active ? "bg-foreground text-background" : "bg-background hover:bg-muted")}
    >
      {label}
    </button>
  );
  const verSwitch = (
    <span className="inline-flex overflow-hidden rounded-full border border-foreground/70 text-xs">
      {(["v1", "v2"] as const).map((v) => (
        <button
          key={v}
          type="button"
          disabled={v === "v2" && !r2}
          onClick={() => {
            setVer(v);
            setAnchor(null);
          }}
          className={cn("px-3 py-1 font-semibold disabled:opacity-40", ver === v ? "bg-foreground text-background" : "bg-background hover:bg-muted")}
        >
          {v === "v1" ? "After v1 · all industries" : `After v2 · ${persona}`}
        </button>
      ))}
    </span>
  );

  return (
    <div className="space-y-4">
      {/* Scores */}
      <div className="grid gap-3 sm:grid-cols-3">
        <ScoreCard title="Before" sub="your page today" score={t?.rollup?.overall?.pct ?? null} pillars={basePillars} />
        <ScoreCard
          title="After v1 · for all industries"
          sub={r1 ? `UVP ${r1.hero.score}/50 ·` : ""}
          badge={<Badge tone="test">A/B tested</Badge>}
          score={p1?.variant_pct ?? null}
          delta={p1?.delta_pts ?? null}
          pillars={projPillars(p1)}
          base={basePillars}
          active={ver === "v1"}
          onClick={() => setVer("v1")}
        />
        {r2 ? (
          <ScoreCard
            title={`After v2 · for ${persona}`}
            sub={`UVP ${r2.hero.score}/50 ·`}
            badge={<Badge tone="proposal">proposal</Badge>}
            score={p2?.variant_pct ?? null}
            delta={p2?.delta_pts ?? null}
            pillars={projPillars(p2)}
            base={basePillars}
            active={ver === "v2"}
            onClick={() => setVer("v2")}
          />
        ) : (
          <div className="rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground">After v2 isn&apos;t ready.</div>
        )}
      </div>
      {!p1 && <p className="text-xs text-muted-foreground">The new versions are scored while their checks run; the scores appear here when done.</p>}
      {drops.length > 0 && (
        <p className="flex items-center gap-1.5 text-sm text-red-700">
          <AlertTriangle className="h-4 w-4" /> After v1 scores lower than today on {drops.map((k) => `${k} (${pctText(basePillars[k])} → ${pctText(projPillars(p1)[k])})`).join(", ")}: worth a look before
          you approve.
        </p>
      )}

      {/* The new promise, who it's for, the hypothesis */}
      {r && hero ? (
        <div className={cn("rounded-2xl border p-4", v2 ? "border-amber-300 bg-amber-50/60" : "border-emerald-200 bg-emerald-50/60")}>
          <div className={cn("text-xs font-semibold uppercase tracking-wide", v2 ? "text-amber-700" : "text-emerald-700")}>{name} · the new promise (UVP)</div>
          <div className="mt-1 font-serif text-2xl leading-tight sm:text-3xl">{hero.headline}</div>
          {hero.subhead && <div className="mt-1 text-base text-muted-foreground">{hero.subhead}</div>}
          <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[7rem_1fr]">
            <dt className="font-semibold text-muted-foreground">For</dt>
            <dd>{r.audience || (v2 ? persona : "Business buyers in any industry")}</dd>
            <dt className="font-semibold text-muted-foreground">Hypothesis</dt>
            <dd>{r.hypothesis}</dd>
            {r.cta_plan && (
              <>
                <dt className="font-semibold text-muted-foreground">Buttons</dt>
                <dd>
                  {r.cta_plan.platform_label || "Build an agent"} (platform) · {r.cta_plan.sales_label || "Talk to sales"} (sales) · leads with{" "}
                  {r.cta_plan.lead === "sales" ? "talk to sales" : "the platform"}
                </dd>
              </>
            )}
          </dl>
          <div className={cn("mt-3 rounded-lg border px-3 py-2 text-sm", v2 ? "border-amber-300 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900")}>
            {v2 ? (
              <>
                <b>A proposal, not tested here:</b> v2 speaks to one persona only. Most people who visit the page aren&apos;t that persona, so testing v2 on everyone would
                judge it unfairly. It&apos;s meant to be its own page for that persona (for example behind a campaign aimed at them), and tested there.
              </>
            ) : (
              <>
                <b>Why this version is the one we A/B test:</b> your page today is seen by buyers from every industry. v1 is written for that same mix of people, so testing it
                against Before is a fair, like-for-like comparison. Testing one new version also keeps the result clear and needs half the visitors of a three-way split.
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <span>
            {name} didn&apos;t complete{(v2 ? t?.rebuild_industry : t?.rebuild)?.error ? `: ${(v2 ? t.rebuild_industry : t.rebuild).error}` : ""}. The teardown and the test are not affected.
          </span>
          <RunButton experimentId={exp.id} label={`Rebuild ${name}`} version={v2 ? "C" : "B"} />
        </div>
      )}

      {/* The pages */}
      <div ref={top} className="flex scroll-mt-4 flex-wrap items-center gap-3">
        <span className="inline-flex overflow-hidden rounded-full border border-foreground/70">
          {viewBtn("Side by side", view === "side", () => setView("side"))}
          {viewBtn("Before only", view === "before", () => setView("before"))}
          {viewBtn("After v1 only", view === "after" && ver === "v1", () => {
            setVer("v1");
            setView("after");
          })}
          {viewBtn(
            "After v2 only",
            view === "after" && ver === "v2",
            () => {
              setVer("v2");
              setView("after");
            },
            !r2
          )}
        </span>
        <span className="flex-1" />
        {view === "side" && (
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-foreground" checked={sync} onChange={(e) => setSync(e.target.checked)} /> Scroll both together
          </label>
        )}
        <span className="inline-flex rounded-md border border-border p-0.5">
          <button type="button" onClick={() => setDevice("desktop")} className={cn("rounded px-2 py-1", device === "desktop" && "bg-muted")} aria-label="Desktop view">
            <Monitor className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setDevice("mobile")} className={cn("rounded px-2 py-1", device === "mobile" && "bg-muted")} aria-label="Mobile view">
            <Smartphone className="h-4 w-4" />
          </button>
        </span>
      </div>
      <div className="flex gap-4">
        {view !== "after" && (
          <PagePanel
            key={`before-${device}-${ver}-${anchor ?? 0}`}
            src={beforeSrc}
            name="Before"
            title="your page today"
            tone="before"
            device={device}
            height={view === "side" ? 1000 : 1100}
            frameRef={(el) => (frames.current.before = el)}
            onRatio={view === "side" ? onBefore : undefined}
          />
        )}
        {view !== "before" && (
          <PagePanel
            key={`after-${device}-${ver}-${anchor ?? 0}`}
            src={afterSrc}
            name={name}
            header={view === "side" ? verSwitch : undefined}
            title={v2 ? `for ${persona} · ${changes.length} changes in green · a proposal, not tested` : `for all industries · ${changes.length} changes in green · the version we test`}
            tone={v2 ? "v2" : "v1"}
            device={device}
            height={view === "side" ? 1000 : 1100}
            frameRef={(el) => (frames.current.after = el)}
            onRatio={view === "side" ? onAfter : undefined}
          />
        )}
      </div>
      {!v2 && pending.length > 0 && (
        <p className="text-sm text-amber-800">
          Showing the {confirmed ? "wording you've chosen" : "safe wording"}: {pending.length - confirmed} of {pending.length} claims wait for your OK in step 5. Confirming one updates this
          preview.
        </p>
      )}

      {/* What was wrong, what this version does */}
      <div className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <h3 className="mb-1 text-base">What was wrong</h3>
          <ul className="space-y-1.5">
            {wrong.map((x, i) => (
              <li key={i} className="flex items-start gap-2">
                <X className="mt-0.5 h-4 w-4 shrink-0 text-red-600" /> {x}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="mb-1 text-base">What {name} does</h3>
          <ul className="space-y-1.5">
            {done.slice(0, SUMMARY_MAX).map((x, i) => (
              <li key={i} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  {x}{" "}
                  <button type="button" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => show(i + 1)}>
                    show
                  </button>
                </span>
              </li>
            ))}
            {done.length > SUMMARY_MAX && <li className="pl-6 text-xs text-muted-foreground">…and {done.length - SUMMARY_MAX} more, in “Every change” below.</li>}
          </ul>
        </div>
      </div>

      {/* Details */}
      <div className="space-y-2">
        {changes.length > 0 && (
          <Fold title={`Every change, section by section (${changes.length})`}>
            <ChangeList changes={changes} blocks={blocks} onShow={show} beforeLabel="Before" afterLabel={name} />
            {!v2 && (
              <div className="mt-3">
                <PlanNotes gaps={rev.projection?.coverage_gaps ?? []} dropped={rev.projection?.dropped_edits ?? []} />
              </div>
            )}
          </Fold>
        )}
        {r && (plan.length > 0 || (r.additions?.length ?? 0) > 0) && <PagePlan r={r} open={false} />}
        {r && (
          <Fold title={`Full copy for designers (all ${r.sections.length} sections as text)`}>
            <div className="space-y-4">
              {r.summary && <p className="whitespace-pre-line text-sm">{r.summary}</p>}
              {r.sections.map((s: Any, i: number) => (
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
              <div className="flex justify-end">
                <RunButton experimentId={exp.id} label={`Rebuild ${name} again`} version={v2 ? "C" : "B"} />
              </div>
            </div>
          </Fold>
        )}
        {r && r.hero_alternatives.length > 0 && (
          <Fold title={`Other headlines to try (${r.hero_alternatives.length})`}>
            <div className="space-y-2 text-sm">
              {r.hero_alternatives.map((h: Any, i: number) => (
                <div key={i} className="rounded-md border border-border px-3 py-2">
                  <b>{h.headline}</b> <span className="text-xs text-muted-foreground">· UVP {h.score}/50</span>
                  {h.subhead && <div className="text-xs text-muted-foreground">{h.subhead}</div>}
                  {h.hypothesis && <div className="mt-1 text-xs">{h.hypothesis}</div>}
                </div>
              ))}
            </div>
          </Fold>
        )}
        {v2 && r2 && r2.open_flags.length + r2.auto_flags.length > 0 && (
          <Fold title={`Claims to confirm before v2 could go live (${r2.open_flags.length + r2.auto_flags.length})`}>
            <div className="space-y-3">
              <FlagList title="Needs proof (the agent asked)" note="The agent knew these need a number, a source or product confirmation." items={r2.open_flags} />
              <FlagList title="Not on your current page (found by the automatic check)" note="Numbers, certifications or superlatives v2 uses that today's page doesn't contain." items={r2.auto_flags} />
            </div>
          </Fold>
        )}
      </div>
    </div>
  );
}
