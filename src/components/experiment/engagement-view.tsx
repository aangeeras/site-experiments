"use client";

import type { AnalysisRow } from "@/lib/workflow/report";

// Secondary metrics under the findings: which next step visitors took, how far
// they read, and where they clicked. Descriptive only: the verdict is decided
// by the pre-registered metric (a click on either next step).

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");

function Bar({ n, d, tone }: { n: number; d: number; tone: "A" | "B" }) {
  const w = d ? Math.min(100, (n / d) * 100) : 0;
  return (
    <div className="h-2 w-full rounded bg-muted">
      <div className={tone === "A" ? "h-2 rounded bg-red-400" : "h-2 rounded bg-sky-500"} style={{ width: `${w}%` }} />
    </div>
  );
}

export function EngagementView({ row }: { row: AnalysisRow }) {
  const e = row.engagement;
  if (!e) return null;
  const A = row.analysis.A;
  const B = row.analysis.B;
  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="font-medium">How visitors engaged · {row.label}</div>
        <span className="text-xs text-muted-foreground">secondary measures; they don&apos;t decide the verdict</span>
      </div>

      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Which next step they took</div>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 pr-3 font-medium">Version</th>
              <th className="py-1 pr-3 font-medium">Build an agent</th>
              <th className="py-1 font-medium">Talk to sales</th>
            </tr>
          </thead>
          <tbody>
            {(["A", "B"] as const).map((arm) => {
              const n = arm === "A" ? A.exposures : B.exposures;
              return (
                <tr key={arm} className="border-t border-border">
                  <td className="py-1.5 pr-3">{arm === "A" ? "A · current" : "B · new"}</td>
                  <td className="py-1.5 pr-3 tabular-nums">
                    {e.clicks[arm].platform} <span className="text-xs text-muted-foreground">({pct(e.clicks[arm].platform, n)} of visitors)</span>
                  </td>
                  <td className="py-1.5 tabular-nums">
                    {e.clicks[arm].sales} <span className="text-xs text-muted-foreground">({pct(e.clicks[arm].sales, n)} of visitors)</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {e.sections.length > 0 && (
        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">How far they read: share of visitors who reached each main section (sections numbered top to bottom in each version)</div>
          <div className="space-y-1.5">
            {e.sections.map((s) => (
              <div key={s.section} className="grid grid-cols-[minmax(0,14rem)_1fr_1fr] items-center gap-3 text-xs">
                <span className="truncate" title={`A: ${s.label.A}\nB: ${s.label.B}`}>
                  {s.section + 1}. {s.label.B || s.label.A}
                </span>
                <span className="flex items-center gap-2">
                  <Bar n={s.A} d={A.exposures} tone="A" />
                  <span className="w-10 shrink-0 tabular-nums">{pct(s.A, A.exposures)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <Bar n={s.B} d={B.exposures} tone="B" />
                  <span className="w-10 shrink-0 tabular-nums">{pct(s.B, B.exposures)}</span>
                </span>
              </div>
            ))}
            <div className="grid grid-cols-[minmax(0,14rem)_1fr_1fr] gap-3 text-[11px] text-muted-foreground">
              <span />
              <span>A · current</span>
              <span>B · new</span>
            </div>
          </div>
        </div>
      )}

      {e.click_sections.length > 0 && (
        <div>
          <div className="mb-1 text-xs font-medium text-muted-foreground">Where they clicked: next-step clicks by the section they were in</div>
          <ul className="space-y-0.5 text-xs">
            {e.click_sections.map((s) => (
              <li key={s.section}>
                {s.section < 0 ? "Top of the page" : `${s.section + 1}. ${s.label.B || s.label.A}`}: A {s.A} · B {s.B}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
