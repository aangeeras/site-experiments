import { CHECKLIST, REQUIREMENTS, REQUIREMENT_PAGES, type Pillar } from "./checklist";
import type { CheckResult, PassC, Rollup, Tally } from "./schemas";

const PILLARS: Pillar[] = ["Motivation", "Value", "Anxiety", "CTA"];

function tally(rows: CheckResult[]): Tally {
  const scored = rows.filter((r) => r.score !== null);
  const earned = scored.reduce((a, r) => a + (r.score ?? 0), 0);
  const possible = scored.length * 2;
  return { earned, possible, pct: possible ? Math.round((earned / possible) * 1000) / 10 : null, scored: scored.length, na: rows.length - scored.length };
}

/** Totals per the master prompt's scoring rules: N/A rows count toward
 *  neither earned nor possible; possible = 2 × scored checks. */
export function rollup(checks: CheckResult[]): Rollup {
  const reqs = [...new Set(checks.map((c) => c.requirement))].sort((a, b) => a - b);
  const by_pillar = PILLARS.map((p) => ({ pillar: p, ...tally(checks.filter((c) => c.pillar === p)) }));
  const ranked = by_pillar.filter((p) => p.pct !== null).sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0));
  return {
    overall: tally(checks),
    by_requirement: reqs.map((r) => ({
      requirement: r,
      name: REQUIREMENTS[r] ?? "User-added",
      ...tally(checks.filter((c) => c.requirement === r)),
    })),
    by_pillar,
    weakest_pillar: ranked[0]?.pillar ?? null,
  };
}

/**
 * Merges model scores onto the fixed checklist. Every checklist row comes out
 * with a score or an N/A reason: a check the model skipped is reported as
 * N/A ("not scored by the model") rather than silently dropped, so gaps are
 * visible. User-added checks (ids not in the checklist) are appended.
 */
export function mergeChecks(
  results: PassC["checks"],
  forced: Record<string, string> = {},
  opts: { allowUserAdded?: boolean } = {}
): CheckResult[] {
  const byId = new Map(results.map((r) => [r.id, r]));
  const out: CheckResult[] = CHECKLIST.map((c) => {
    const r = byId.get(c.id);
    const forcedNa = forced[c.id];
    if (forcedNa) {
      return base(c, null, forcedNa, "", "—");
    }
    if (!r) return base(c, null, "Not scored by the model in this run.", "", "");
    return base(c, r.score, r.score === null ? r.na_reason || "N/A (no reason given)" : "", r.details, r.solution);
  });
  for (const r of results) {
    if (CHECKLIST.some((c) => c.id === r.id)) continue;
    // Rows the model invented are dropped unless the user asked to add checks.
    if (!opts.allowUserAdded) continue;
    const pillar = (PILLARS.find((p) => p.toLowerCase() === String(r.pillar ?? "").toLowerCase()) ?? "Value") as Pillar;
    const req = Number(r.requirement) || 8;
    out.push({
      id: r.id,
      requirement: req,
      requirement_name: REQUIREMENTS[req] ?? "User-added",
      pages: REQUIREMENT_PAGES[req] ?? "Landing page",
      pillar,
      item: r.item ?? "User-added check",
      score: r.score,
      na_reason: r.score === null ? r.na_reason : "",
      details: r.details,
      solution: r.solution,
      user_added: true,
    });
  }
  return out;

  function base(c: (typeof CHECKLIST)[number], score: 0 | 1 | 2 | null, na: string, details: string, solution: string): CheckResult {
    return {
      id: c.id,
      requirement: c.requirement,
      requirement_name: REQUIREMENTS[c.requirement],
      pages: REQUIREMENT_PAGES[c.requirement],
      pillar: c.pillar,
      item: c.item,
      score,
      na_reason: na,
      details,
      solution,
    };
  }
}
