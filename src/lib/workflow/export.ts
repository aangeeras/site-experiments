import type { Teardown } from "./teardown/schemas";
import { teardownMarkdown } from "./teardown/markdown";
import type { Report } from "./report";
import type { AppliedChange } from "./variant";

// "Download report": the whole experiment page as one Markdown file, in the
// page's order: who it's for, before and after, the teardown, the approval,
// what we expect, and the simulated test. Every number comes from code.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const pct = (x: number | null | undefined, d = 1) => (x == null ? "N/A" : `${(x * 100).toFixed(d)}%`);
const pts = (x: number | null | undefined) => (x == null ? "N/A" : `${Math.round(x * 10) / 10}%`);
const VERDICT: Record<string, string> = {
  ship_b: "After v1 wins",
  keep_a: "Before wins",
  inconclusive: "Can't tell yet",
  insufficient_data: "Not enough visitors yet",
};
const RUN: Record<string, string> = { estimate: "If our estimate is right", clear: "Example: a clear win", inconclusive: "Example: too close to call" };

function change(c: AppliedChange, i: number): string {
  const live = c.use_pending && c.pending_after ? c.pending_after : c.after;
  const what =
    c.op === "move_before"
      ? `Moved “${c.before.slice(0, 80)}”`
      : c.op === "remove_section"
        ? `Removed the section “${c.before.slice(0, 80)}”`
        : c.op === "add_section"
          ? `New section: “${c.after}”${c.body ? ` · ${c.body}` : ""}${c.bullets?.length ? ` · ${c.bullets.join("; ")}` : ""}`
          : c.op === "add_cta"
            ? `New button: “${live}” → ${c.href ?? ""}`
            : c.op === "visual_note"
              ? `Sample image: ${c.after}`
              : `“${c.before.slice(0, 160)}” → “${live}”`;
  const claim = c.pending_after ? ` _(claim “${c.pending_claim ?? ""}”: ${c.use_pending ? "confirmed" : "not confirmed, safe wording"})_` : "";
  return `${i + 1}. ${what}${claim}${c.rationale ? ` — why: ${c.rationale}` : ""}`;
}

function version(lines: string[], name: string, r: Any, proj: Any, changes: AppliedChange[]) {
  lines.push(`### ${name}`, "");
  if (!r) {
    lines.push("Not available.", "");
    return;
  }
  lines.push(`**Promise (UVP, ${r.hero.score}/50):** ${r.hero.headline}${r.hero.subhead ? ` — ${r.hero.subhead}` : ""}`, "");
  if (r.audience) lines.push(`**For:** ${r.audience}`, "");
  if (r.hypothesis) lines.push(`**Hypothesis:** ${r.hypothesis}`, "");
  if (proj?.variant_pct !== undefined) lines.push(`**Checklist score:** ${pts(proj.variant_pct)} (${proj.delta_pts >= 0 ? "+" : ""}${proj.delta_pts} points vs Before)`, "");
  if (changes.length) lines.push(`**Changes on the page (${changes.length}):**`, "", ...changes.map(change), "");
}

export function exportMarkdown(opts: { report: Report; exp: Any; snap: Any; rev: Any; approvals: Any[] }): string {
  const { report, exp, rev, approvals } = opts;
  const t = exp.assessment as Teardown | null;
  const r1 = t?.rebuild?.status === "ok" ? t.rebuild : null;
  const r2 = t?.rebuild_industry?.status === "ok" ? t.rebuild_industry : null;
  const rule = report.experiment.decision_rule;
  const lines: string[] = [];
  lines.push(`# ${exp.title ?? "Experiment"}`, "", `_Exported ${new Date().toISOString().slice(0, 10)} · status: ${exp.status}_`, "");

  lines.push("## 1. Input", "", `${opts.snap?.source_note ?? ""}`, "");
  lines.push("## 2. Who it's for", "", `After v1: business buyers in any industry. After v2: ${r2?.industry?.name ?? "one persona"}. Main button: ${exp.intended_action}.`, "");

  lines.push("## 3. Before and after", "");
  if (t) {
    lines.push(`| | Checklist score | Motivation | Value | Anxiety | CTA |`, `|---|---|---|---|---|---|`);
    const p = (x: Any) => (k: string) => pts(x?.by_pillar?.[k]?.variant);
    const base = Object.fromEntries(t.rollup.by_pillar.map((b) => [b.pillar, b.pct]));
    lines.push(`| Before | ${pts(t.rollup.overall.pct)} | ${pts(base.Motivation)} | ${pts(base.Value)} | ${pts(base.Anxiety)} | ${pts(base.CTA)} |`);
    if (rev?.projection?.variant_pct !== undefined) {
      const f = p(rev.projection);
      lines.push(`| After v1 · all industries | ${pts(rev.projection.variant_pct)} | ${f("Motivation")} | ${f("Value")} | ${f("Anxiety")} | ${f("CTA")} |`);
    }
    if (r2?.projection && "variant_pct" in r2.projection) {
      const f = p(r2.projection);
      lines.push(`| After v2 · ${r2.industry?.name ?? ""} | ${pts((r2.projection as Any).variant_pct)} | ${f("Motivation")} | ${f("Value")} | ${f("Anxiety")} | ${f("CTA")} |`);
    }
    lines.push("");
  }
  version(lines, "After v1 · for all industries (the version we A/B test)", r1, rev?.projection, (rev?.changes ?? []) as AppliedChange[]);
  version(lines, `After v2 · for ${r2?.industry?.name ?? "one persona"} (a proposal, not tested)`, r2, r2?.projection, r2?.page && "changes" in r2.page ? r2.page.changes : []);

  lines.push("## 4. Teardown of your page today", "");
  // The teardown's own headings sit one level under this step.
  if (t) lines.push(teardownMarkdown(t, exp.title ?? undefined).replace(/^(#+) /gm, "##$1 "), "");

  lines.push("## 5. Approval", "");
  const pending = ((rev?.changes ?? []) as AppliedChange[]).filter((c) => c.pending_after);
  if (pending.length) {
    lines.push(`Claims your current page doesn't back (${pending.filter((c) => c.use_pending).length} of ${pending.length} confirmed):`, "");
    for (const c of pending) lines.push(`- ${c.use_pending ? "Confirmed" : "Safe wording used"}: “${c.use_pending ? c.pending_after : c.after}”`);
    lines.push("");
  }
  for (const a of approvals) lines.push(`- ${new Date(a.created_at).toISOString().slice(0, 16).replace("T", " ")} · ${a.kind} · ${a.decision}${a.note ? ` · “${a.note}”` : ""}`);
  lines.push("", `Decision rule, fixed at approval: ${rule.metric}. After v1 wins if the chance it is better is at least ${pct(rule.prob_threshold, 0)}, with at least ${rule.n_min_per_arm} visitors per page; Before wins at the same bar the other way; otherwise "can't tell yet".`, "");

  lines.push("## 6. What we expect (estimate, not data)", "");
  const pr = report.projection as Any;
  if (pr?.relative_lift) {
    lines.push(`Before: ${pct(rule.baseline_rate)} of visitors take a next step (assumed). After v1: ${pct(rule.baseline_rate * (1 + pr.relative_lift.mid))} (estimated ${pr.relative_lift.mid >= 0 ? "+" : ""}${pct(pr.relative_lift.mid, 0)}, likely ${pct(pr.relative_lift.low, 0)} to ${pct(pr.relative_lift.high, 0)}), from the checklist scores.`, "");
  }

  lines.push("## 7. Simulated test", "", "Pretend visitors sent through the same assignment, recording and decision rule as the real test link. Simulated runs test the test; only real visitors show how the page performs.", "");
  lines.push(`| Run | Before | After v1 | Result | Chance After v1 is better | Difference (95% range) |`, `|---|---|---|---|---|---|`);
  for (const a of report.analyses) {
    const x = a.analysis;
    const name = a.source === "real" ? "REAL visitors" : `SIMULATED · ${RUN[a.scenario ?? ""] ?? a.scenario}`;
    if (a.source === "real" && x.A.exposures + x.B.exposures === 0) {
      lines.push(`| ${name} | – | – | None yet | – | – |`);
      continue;
    }
    lines.push(
      `| ${name} | ${pct(x.A.rate, 2)} (${x.A.conversions}/${x.A.exposures}) | ${pct(x.B.rate, 2)} (${x.B.conversions}/${x.B.exposures}) | ${VERDICT[x.verdict] ?? x.verdict} | ${pct(x.p_b_better, 0)} | ${pct(x.diff, 2)} (${pct(x.ci95[0], 2)} to ${pct(x.ci95[1], 2)}) |`
    );
  }
  lines.push("", exp.status === "rolled_out" ? `**Winner approved:** ${exp.rollout_arm === "B" ? "After v1" : "Before"} (on the test link).` : "_No winner approved yet._", "");
  return lines.join("\n");
}
