import type { SupabaseClient } from "@supabase/supabase-js";
import { analyze, type Analysis, type DecisionRule } from "./stats";
import { SCENARIO_NAMES, scenarioFor, type ScenarioName } from "./simulate";
import type { Assessment, Findings } from "./schemas";
import type { Projection } from "./projection";

export type AnalysisRow = {
  source: "real" | "synthetic";
  scenario: string | null;
  label: string;
  analysis: Analysis;
};

export type Report = {
  experiment: {
    id: string;
    status: string;
    title: string | null;
    intended_action: string;
    assessment: Assessment | null;
    decision_rule: DecisionRule;
    current_revision_id: string | null;
    rollout_arm: string | null;
    findings: (Findings & { audit?: unknown }) | null;
  };
  analyses: AnalysisRow[];
  projection: Projection | null;
};

/** All numbers in the report are computed here, by code, from event counts. */
export async function loadReport(db: SupabaseClient, id: string): Promise<Report> {
  const { data: exp, error } = await db.from("experiments").select("*").eq("id", id).single();
  if (error || !exp) throw new Error("experiment not found");
  const { data: counts } = await db
    .from("experiment_counts")
    .select("*")
    .eq("experiment_id", id)
    .in("source", ["real", "synthetic"]);

  const groups = new Map<string, { source: "real" | "synthetic"; scenario: string | null; A: { exposures: number; conversions: number }; B: { exposures: number; conversions: number } }>();
  // Real traffic always gets a row, even when empty, so "no real evidence" is explicit.
  groups.set("real|", { source: "real", scenario: null, A: { exposures: 0, conversions: 0 }, B: { exposures: 0, conversions: 0 } });
  for (const r of counts ?? []) {
    const key = `${r.source}|${r.scenario ?? ""}`;
    if (!groups.has(key)) {
      groups.set(key, { source: r.source, scenario: r.scenario || null, A: { exposures: 0, conversions: 0 }, B: { exposures: 0, conversions: 0 } });
    }
    const g = groups.get(key)!;
    g[r.arm as "A" | "B"] = { exposures: Number(r.exposures), conversions: Number(r.conversions) };
  }

  const rule = exp.decision_rule as DecisionRule;
  const analyses: AnalysisRow[] = [...groups.values()].map((g) => ({
    source: g.source,
    scenario: g.scenario,
    label:
      g.source === "real"
        ? "REAL visitors"
        : SCENARIO_NAMES.includes(g.scenario as ScenarioName)
          ? scenarioFor(g.scenario as ScenarioName, rule).label
          : `SIMULATED: ${g.scenario}`,
    analysis: analyze(g.A, g.B, rule),
  }));

  let projection: Projection | null = null;
  if (exp.current_revision_id) {
    const { data: rev } = await db.from("variant_revisions").select("projection").eq("id", exp.current_revision_id).single();
    projection = (rev?.projection as Projection) ?? null;
  }
  return { experiment: exp, analyses, projection };
}

export function reportMarkdown(r: Report): string {
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  const lines: string[] = [];
  lines.push(`# Findings: ${r.experiment.title ?? r.experiment.id}`, "");
  lines.push(`**Hypothesis:** ${r.experiment.assessment?.hypothesis ?? "(none)"}`, "");
  lines.push(`**Pre-registered rule:** ${r.experiment.decision_rule.metric}. Ship B if P(B>A) ≥ ${r.experiment.decision_rule.prob_threshold} with ≥ ${r.experiment.decision_rule.n_min_per_arm} visitors per arm; keep A if P(A>B) ≥ ${r.experiment.decision_rule.prob_threshold}; otherwise inconclusive.`, "");
  for (const a of r.analyses) {
    const x = a.analysis;
    lines.push(`## ${a.label}`, "");
    lines.push(`| Arm | Visitors | Conversions | Rate |`, `|---|---|---|---|`);
    lines.push(`| A (baseline) | ${x.A.exposures} | ${x.A.conversions} | ${pct(x.A.rate)} |`);
    lines.push(`| B (variant) | ${x.B.exposures} | ${x.B.conversions} | ${pct(x.B.rate)} |`, "");
    lines.push(`Difference ${pct(x.diff)} (95% CI ${pct(x.ci95[0])} to ${pct(x.ci95[1])}), P(B>A) = ${x.p_b_better.toFixed(3)}. **Verdict: ${x.verdict}**. ${x.reason}`, "");
  }
  if (r.projection) {
    const pr = r.projection;
    lines.push(`## PROJECTION (model estimate, not evidence)`, "");
    if (pr.baseline_pct !== undefined) {
      lines.push(`Checklist score ${pr.baseline_pct}% → ${pr.variant_pct}% (${pr.delta_pts >= 0 ? "+" : ""}${pr.delta_pts} pts). Projected relative lift ${pct(pr.relative_lift.low)} to ${pct(pr.relative_lift.high)} (mid ${pct(pr.relative_lift.mid)}), assuming ${pct(pr.assumptions.lift_per_10pts)} per 10 checklist points.`, "");
    } else {
      lines.push(`Rubric score ${pr.baseline_weighted} → ${pr.variant_weighted}. Projected relative lift ${pct(pr.relative_lift.low)} to ${pct(pr.relative_lift.high)} (mid ${pct(pr.relative_lift.mid)}).`, "");
    }
  }
  if (r.experiment.findings) {
    const f = r.experiment.findings;
    lines.push(`## Narrative`, "", `**${f.headline}**`, "", f.real_evidence, "", f.simulated, "", f.projection, "", `**Recommendation:** ${f.recommendation}`, "");
    if (f.caveats.length) lines.push(...f.caveats.map((c) => `- ${c}`), "");
  }
  lines.push(`_Rollout requires a separate human approval._`);
  return lines.join("\n");
}
