"use client";

import { Download, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Teardown, CheckResult } from "@/lib/workflow/teardown/schemas";
import { RebuildView } from "./rebuild-view";

const pctText = (p: number | null) => (p === null ? "N/A" : `${Math.round(p)}%`);

function ScoreChip({ c }: { c: CheckResult }) {
  const s = c.score;
  return (
    <span
      title={s === null ? `N/A – ${c.na_reason}` : undefined}
      className={cn(
        "inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded px-1.5 font-mono text-xs font-semibold",
        s === 2 && "bg-emerald-500/15 text-emerald-600",
        s === 1 && "bg-amber-500/15 text-amber-600",
        s === 0 && "bg-destructive/15 text-destructive",
        s === null && "bg-muted text-muted-foreground"
      )}
    >
      {s === null ? "N/A" : s}
    </span>
  );
}

function Fold({ title, children, open }: { title: React.ReactNode; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group rounded-lg border border-border">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium marker:text-muted-foreground">{title}</summary>
      <div className="border-t border-border p-3">{children}</div>
    </details>
  );
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-left text-muted-foreground">
          <tr>
            {head.map((h) => (
              <th key={h} className="py-1 pr-3 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="align-top">
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              {r.map((c, j) => (
                <td key={j} className="py-1.5 pr-3">
                  <div className="line-clamp-3" title={typeof c === "string" ? c : undefined}>
                    {c}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Step 3: the teardown of the current page. With `compact` (experiments with
 * After v1 and After v2), the rebuilt pages and the hypothesis are shown in
 * "Before and after" instead, next to the pages themselves.
 */
export function TeardownView({
  t,
  experimentId,
  compact = false,
  blocks = [],
}: {
  t: Teardown;
  experimentId: string;
  compact?: boolean;
  /** The page's blocks, to name sections by their words instead of block ids. */
  blocks?: Array<{ id: string; text: string }>;
}) {
  const text = new Map(blocks.map((b) => [b.id, b.text]));
  const sectionName = (ref: string) => {
    const id = ref.match(/\bb\d+/)?.[0];
    const words = id ? text.get(id) : undefined;
    return words ? `“${words.slice(0, 50)}${words.length > 50 ? "…" : ""}”` : ref;
  };
  const s = t.synthesis;
  // With versions B and C, the test is version B as a whole (its hypothesis), not fix #1.
  const fullRework = !!t.rebuild_industry && t.rebuild?.status === "ok" && t.hypothesis === t.rebuild.hypothesis;
  // Only on teardowns made before the rebuilt page replaced them.
  const mf = s.messaging_flow;
  const byReq = new Map<number, CheckResult[]>();
  for (const c of t.checks) byReq.set(c.requirement, [...(byReq.get(c.requirement) ?? []), c]);

  return (
    <div className="space-y-4">
      {/* Overview */}
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <div className="text-xs text-muted-foreground">{compact ? "Before · your page today" : "Overall checklist score"}</div>
          <div className="text-4xl font-semibold tabular-nums">
            {pctText(t.rollup.overall.pct)}
            <span className="ml-2 text-base font-normal text-muted-foreground">
              {t.rollup.overall.earned}/{t.rollup.overall.possible}
            </span>
          </div>
        </div>
        <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
          {t.rollup.by_pillar.map((p) => (
            <div key={p.pillar} className={cn("rounded-lg border p-2", p.pillar === t.rollup.weakest_pillar ? "border-amber-500/60" : "border-border")}>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                {p.pillar}
                {p.pillar === t.rollup.weakest_pillar && <span className="text-amber-600">weakest</span>}
              </div>
              <div className="text-lg font-semibold tabular-nums">
                {pctText(p.pct)} <span className="text-xs font-normal text-muted-foreground">{p.earned}/{p.possible}</span>
              </div>
              <div className="mt-1 h-1.5 rounded bg-muted">
                <div className="h-1.5 rounded bg-primary" style={{ width: `${p.pct ?? 0}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      <p className="text-sm">{s.snapshot}</p>

      {compact ? (
        <details className="rounded-lg border border-border">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">
            See the full teardown{" "}
            <span className="font-normal text-muted-foreground">
              · {s.top_fixes.length === 1 ? "the top problem" : `top ${s.top_fixes.length} problems`} to fix · scorecard · message check · structure check{mf ? " · recommended flow" : ""} · assumptions
            </span>
          </summary>
          <div className="space-y-3 border-t border-border p-3">
            <div className="flex flex-wrap gap-2 text-xs">
              <a className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-muted" href={`/api/experiments/${experimentId}/teardown`} target="_blank" rel="noreferrer">
                <FileText className="h-3.5 w-3.5" /> Full teardown (Markdown)
              </a>
              <a className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-muted" href={`/api/experiments/${experimentId}/teardown?download=1`}>
                <Download className="h-3.5 w-3.5" /> Download .md
              </a>
            </div>

            <Fold title={s.top_fixes.length === 1 ? "The top problem to fix" : `Top ${s.top_fixes.length} problems to fix`} open>
              {/* Top 5 fixes: 3-line cards */}
              <div>
                {!compact && <h3 className="mb-2 text-base">Top priority fixes</h3>}
                <ol className="space-y-2">
                  {s.top_fixes.map((f) => (
                    <li
                      key={f.rank}
                      title={`${f.problem}\n\nFix: ${f.fix}${f.draft_copy ? `\n\nDraft copy: ${f.draft_copy}` : ""}\n\nResolves: ${f.checks.join(", ")} (${f.pillar})`}
                      className={cn("rounded-lg border px-3 py-2 text-sm leading-5", !fullRework && f.rank === t.chosen_fix.rank ? "border-foreground/30 bg-muted/60" : "border-border")}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate font-medium">
                          {f.rank}. {f.problem}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">{f.pillar}</span>
                        {!fullRework && f.rank === t.chosen_fix.rank && <span className="ml-auto shrink-0 text-xs text-muted-foreground">tested here</span>}
                      </div>
                      <p className="line-clamp-2">
                        {f.draft_copy ? <>“{f.draft_copy.replace(/\\n/g, " / ")}” </> : null}
                        <span className="text-muted-foreground">
                          {f.fix} · {f.checks.join(", ")}
                        </span>
                      </p>
                    </li>
                  ))}
                </ol>
              </div>

            </Fold>
            <div className="space-y-2">
              <Fold title={`Scorecard: every checklist item, scored (${t.checks.length} checks: ${t.rollup.overall.scored} scored, ${t.rollup.overall.na} N/A)`}>
                <div className="space-y-4">
                  {[...byReq.entries()].map(([req, rows]) => {
                    const r = t.rollup.by_requirement.find((x) => x.requirement === req);
                    return (
                      <div key={req}>
                        <div className="mb-1 flex items-center justify-between text-xs font-medium">
                          <span>
                            {req}. {rows[0].requirement_name} <span className="font-normal text-muted-foreground">· {rows[0].pages}</span>
                          </span>
                          <span className="font-mono text-muted-foreground">
                            {r ? `${r.earned}/${r.possible} · ${pctText(r.pct)}` : ""}
                          </span>
                        </div>
                        <ul className="divide-y divide-border rounded border border-border">
                          {rows.map((c) => (
                            <li key={c.id} className="flex gap-2 px-2 py-1.5 text-xs" title={`${c.item}\n\n${c.score === null ? `N/A – ${c.na_reason}` : c.details}\n\nSolution: ${c.solution}`}>
                              <ScoreChip c={c} />
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-medium">
                                  {c.id} {c.item} <span className="font-normal text-muted-foreground">· {c.pillar}</span>
                                </div>
                                <div className="line-clamp-2 text-muted-foreground">
                                  {c.score === null ? `N/A – ${c.na_reason}` : c.details}
                                  {c.score !== null && c.score < 2 && c.solution ? <span className="text-foreground"> → {c.solution}</span> : null}
                                </div>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </Fold>

              <Fold title="Message check: what buyers need vs what the page says">
                <p className="mb-2 text-xs text-muted-foreground">
                  For each part of the buyer&apos;s decision (the promise, why they&apos;d act, the value, their worries, the call to action): what buyers need, from the research, next to
                  what your page says today, and the gap.
                </p>
                {t.pass_a.buyer_hypothesis?.motivation && (
                  <p className="mb-2 text-xs text-muted-foreground">
                    Buyer data ({t.pass_a.buyer_hypothesis.source === "messaging_data" ? "from your customer data" : "hypothesis"}): {t.pass_a.buyer_hypothesis.motivation} · {t.pass_a.buyer_hypothesis.value} ·{" "}
                    {t.pass_a.buyer_hypothesis.anxiety}
                  </p>
                )}
                <Table
                  head={["Element", "Sub-type", "Buyer needs", "Page says now", "Gap"]}
                  rows={t.pass_a.rows.map((r) => [r.element, r.sub_type, r.buyer_needs, r.page_says, r.gap])}
                />
              </Fold>

              <Fold title="Structure check: which parts of a good page it has">
                <p className="mb-2 text-xs text-muted-foreground">
                  The parts a page that converts usually has, in order (hero, motivation, value, reassurance, offer, FAQ): whether your page has each one, where, and what&apos;s off.
                </p>
                <Table
                  head={["Ideal slot", "Status", "Section", "Proof", "Issue"]}
                  rows={t.pass_b.rows.map((r) => [
                    r.slot,
                    <span
                      key="s"
                      className={cn(
                        "font-mono",
                        r.status === "present" && "text-emerald-600",
                        r.status === "partial" && "text-amber-600",
                        r.status === "missing" && "text-destructive"
                      )}
                    >
                      {r.status}
                    </span>,
                    sectionName(r.section),
                    r.proof,
                    r.issue,
                  ])}
                />
                {t.pass_b.ordering_note && <p className="mt-2 text-xs">{t.pass_b.ordering_note}</p>}
              </Fold>

              {mf && (
                <Fold title="Recommended messaging flow">
                  <dl className="space-y-1 text-sm">
                    <div>
                      <dt className="inline font-medium">UVP: </dt>
                      <dd className="inline">{mf.uvp}</dd>
                    </div>
                    {(["motivation", "value", "anxiety"] as const).map((k) => (
                      <div key={k}>
                        <dt className="inline font-medium capitalize">{k}: </dt>
                        <dd className="inline">{mf[k].join("; ")}</dd>
                      </div>
                    ))}
                    <div>
                      <dt className="inline font-medium">CTA: </dt>
                      <dd className="inline">{mf.cta}</dd>
                    </div>
                  </dl>
                </Fold>
              )}

              {s.outline.length > 0 && (
                <Fold title="Recommended page outline">
                  <ol className="space-y-2 text-sm">
                    {s.outline.map((o, i) => (
                      <li key={i}>
                        <div className="font-medium">
                          {i + 1}. {o.slot}: “{o.headline}”
                        </div>
                        <div className="line-clamp-2 text-xs text-muted-foreground">
                          {o.content}
                          {o.proof ? ` Proof: ${o.proof}.` : ""}
                          {o.reuse ? ` (${o.reuse})` : ""}
                        </div>
                      </li>
                    ))}
                  </ol>
                </Fold>
              )}

              <Fold title="Assumptions & scope">
                <ul className="list-disc space-y-1 pl-5 text-xs">
                  {t.pages_reviewed.map((p, i) => (
                    <li key={`p${i}`}>
                      {p.role}: <span className="break-all">{p.url}</span> ({p.note})
                    </li>
                  ))}
                  {t.capture_limits.map((c, i) => (
                    <li key={`c${i}`}>{c}</li>
                  ))}
                  {s.assumptions.map((a, i) => (
                    <li key={`a${i}`}>{a}</li>
                  ))}
                  <li>Models: {t.models.join(", ")}. Totals computed in code; N/A rows excluded.</li>
                </ul>
              </Fold>
            </div>
          </div>
        </details>
      ) : (
        <>
      <div className="flex flex-wrap gap-2 text-xs">
        <a className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-muted" href={`/api/experiments/${experimentId}/teardown`} target="_blank" rel="noreferrer">
          <FileText className="h-3.5 w-3.5" /> Full teardown (Markdown)
        </a>
        <a className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-muted" href={`/api/experiments/${experimentId}/teardown?download=1`}>
          <Download className="h-3.5 w-3.5" /> Download .md
        </a>
      </div>

      {/* Top 5 fixes: 3-line cards */}
      <div>
        {!compact && <h3 className="mb-2 text-base">Top priority fixes</h3>}
        <ol className="space-y-2">
          {s.top_fixes.map((f) => (
            <li
              key={f.rank}
              title={`${f.problem}\n\nFix: ${f.fix}${f.draft_copy ? `\n\nDraft copy: ${f.draft_copy}` : ""}\n\nResolves: ${f.checks.join(", ")} (${f.pillar})`}
              className={cn("rounded-lg border px-3 py-2 text-sm leading-5", !fullRework && f.rank === t.chosen_fix.rank ? "border-foreground/30 bg-muted/60" : "border-border")}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate font-medium">
                  {f.rank}. {f.problem}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{f.pillar}</span>
                {!fullRework && f.rank === t.chosen_fix.rank && <span className="ml-auto shrink-0 text-xs text-muted-foreground">tested here</span>}
              </div>
              <p className="line-clamp-2">
                {f.draft_copy ? <>“{f.draft_copy.replace(/\\n/g, " / ")}” </> : null}
                <span className="text-muted-foreground">
                  {f.fix} · {f.checks.join(", ")}
                </span>
              </p>
            </li>
          ))}
        </ol>
      </div>

      {!compact && (
        <>
          <div className="rounded-lg border border-border p-3 text-sm">
            {fullRework ? <b>Hypothesis tested (version B, the whole reworked page):</b> : <b>Hypothesis (A/B test of fix #{t.chosen_fix.rank}):</b>} {t.hypothesis}
          </div>

          <RebuildView t={t} experimentId={experimentId} />
        </>
      )}

      <div className="space-y-2">
        <Fold title={`Scorecard: every checklist item, scored (${t.checks.length} checks: ${t.rollup.overall.scored} scored, ${t.rollup.overall.na} N/A)`}>
          <div className="space-y-4">
            {[...byReq.entries()].map(([req, rows]) => {
              const r = t.rollup.by_requirement.find((x) => x.requirement === req);
              return (
                <div key={req}>
                  <div className="mb-1 flex items-center justify-between text-xs font-medium">
                    <span>
                      {req}. {rows[0].requirement_name} <span className="font-normal text-muted-foreground">· {rows[0].pages}</span>
                    </span>
                    <span className="font-mono text-muted-foreground">
                      {r ? `${r.earned}/${r.possible} · ${pctText(r.pct)}` : ""}
                    </span>
                  </div>
                  <ul className="divide-y divide-border rounded border border-border">
                    {rows.map((c) => (
                      <li key={c.id} className="flex gap-2 px-2 py-1.5 text-xs" title={`${c.item}\n\n${c.score === null ? `N/A – ${c.na_reason}` : c.details}\n\nSolution: ${c.solution}`}>
                        <ScoreChip c={c} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">
                            {c.id} {c.item} <span className="font-normal text-muted-foreground">· {c.pillar}</span>
                          </div>
                          <div className="line-clamp-2 text-muted-foreground">
                            {c.score === null ? `N/A – ${c.na_reason}` : c.details}
                            {c.score !== null && c.score < 2 && c.solution ? <span className="text-foreground"> → {c.solution}</span> : null}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </Fold>

        <Fold title="Message check: what buyers need vs what the page says">
          <p className="mb-2 text-xs text-muted-foreground">
            For each part of the buyer&apos;s decision (the promise, why they&apos;d act, the value, their worries, the call to action): what buyers need, from the research, next to
            what your page says today, and the gap.
          </p>
          {t.pass_a.buyer_hypothesis?.motivation && (
            <p className="mb-2 text-xs text-muted-foreground">
              Buyer data ({t.pass_a.buyer_hypothesis.source === "messaging_data" ? "from your customer data" : "hypothesis"}): {t.pass_a.buyer_hypothesis.motivation} · {t.pass_a.buyer_hypothesis.value} ·{" "}
              {t.pass_a.buyer_hypothesis.anxiety}
            </p>
          )}
          <Table
            head={["Element", "Sub-type", "Buyer needs", "Page says now", "Gap"]}
            rows={t.pass_a.rows.map((r) => [r.element, r.sub_type, r.buyer_needs, r.page_says, r.gap])}
          />
        </Fold>

        <Fold title="Structure check: which parts of a good page it has">
          <p className="mb-2 text-xs text-muted-foreground">
            The parts a page that converts usually has, in order (hero, motivation, value, reassurance, offer, FAQ): whether your page has each one, where, and what&apos;s off.
          </p>
          <Table
            head={["Ideal slot", "Status", "Section", "Proof", "Issue"]}
            rows={t.pass_b.rows.map((r) => [
              r.slot,
              <span
                key="s"
                className={cn(
                  "font-mono",
                  r.status === "present" && "text-emerald-600",
                  r.status === "partial" && "text-amber-600",
                  r.status === "missing" && "text-destructive"
                )}
              >
                {r.status}
              </span>,
              sectionName(r.section),
              r.proof,
              r.issue,
            ])}
          />
          {t.pass_b.ordering_note && <p className="mt-2 text-xs">{t.pass_b.ordering_note}</p>}
        </Fold>

        {mf && (
          <Fold title="Recommended messaging flow">
            <dl className="space-y-1 text-sm">
              <div>
                <dt className="inline font-medium">UVP: </dt>
                <dd className="inline">{mf.uvp}</dd>
              </div>
              {(["motivation", "value", "anxiety"] as const).map((k) => (
                <div key={k}>
                  <dt className="inline font-medium capitalize">{k}: </dt>
                  <dd className="inline">{mf[k].join("; ")}</dd>
                </div>
              ))}
              <div>
                <dt className="inline font-medium">CTA: </dt>
                <dd className="inline">{mf.cta}</dd>
              </div>
            </dl>
          </Fold>
        )}

        {s.outline.length > 0 && (
          <Fold title="Recommended page outline">
            <ol className="space-y-2 text-sm">
              {s.outline.map((o, i) => (
                <li key={i}>
                  <div className="font-medium">
                    {i + 1}. {o.slot}: “{o.headline}”
                  </div>
                  <div className="line-clamp-2 text-xs text-muted-foreground">
                    {o.content}
                    {o.proof ? ` Proof: ${o.proof}.` : ""}
                    {o.reuse ? ` (${o.reuse})` : ""}
                  </div>
                </li>
              ))}
            </ol>
          </Fold>
        )}

        <Fold title="Assumptions & scope">
          <ul className="list-disc space-y-1 pl-5 text-xs">
            {t.pages_reviewed.map((p, i) => (
              <li key={`p${i}`}>
                {p.role}: <span className="break-all">{p.url}</span> ({p.note})
              </li>
            ))}
            {t.capture_limits.map((c, i) => (
              <li key={`c${i}`}>{c}</li>
            ))}
            {s.assumptions.map((a, i) => (
              <li key={`a${i}`}>{a}</li>
            ))}
            <li>Models: {t.models.join(", ")}. Totals computed in code; N/A rows excluded.</li>
          </ul>
        </Fold>
      </div>
        </>
      )}
    </div>
  );
}
