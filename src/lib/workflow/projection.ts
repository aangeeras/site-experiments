import type { Rollup } from "./teardown/schemas";

// Projected improvement: a MODEL-BASED ESTIMATE, never evidence. The variant's
// copy checks are re-scored with the same master prompt; the change in the
// checklist score is mapped to a conversion-rate range with fixed, published
// assumptions so the number is reproducible and auditable. It is always shown
// apart from A/B results.

export const PROJECTION_ASSUMPTIONS = {
  // Relative conversion change per +10 percentage points of checklist score.
  // An assumption, not a measured constant. Range is ±50% of the midpoint.
  lift_per_10pts: 0.06,
  uncertainty: 0.5,
  // Never project more than this (copy changes rarely do more).
  cap: 0.5,
} as const;

export type Projection = {
  label: "Projection, not evidence";
  baseline_pct: number;
  variant_pct: number;
  delta_pts: number;
  by_pillar: Record<string, { baseline: number | null; variant: number | null; delta: number | null }>;
  relative_lift: { low: number; mid: number; high: number };
  projected_rate: { baseline: number; low: number; mid: number; high: number };
  assumptions: typeof PROJECTION_ASSUMPTIONS & { baseline_rate: number };
  // kept for older experiments' UI
  baseline_weighted?: number;
  variant_weighted?: number;
  delta_points?: number;
};

function round(x: number, dp = 3) {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

export function projectFromChecklist(baseline: Rollup, variant: Rollup, baselineRate: number): Projection {
  const A = PROJECTION_ASSUMPTIONS;
  const b = baseline.overall.pct ?? 0;
  const v = variant.overall.pct ?? 0;
  const delta = v - b;
  const clamp = (x: number) => Math.max(-A.cap, Math.min(A.cap, x));
  const mid = clamp((delta / 10) * A.lift_per_10pts);
  const spread = Math.abs(mid) * A.uncertainty;
  const lift = { low: clamp(mid - spread), mid, high: clamp(mid + spread) };
  const by_pillar: Projection["by_pillar"] = {};
  for (const p of baseline.by_pillar) {
    const vp = variant.by_pillar.find((x) => x.pillar === p.pillar);
    by_pillar[p.pillar] = {
      baseline: p.pct,
      variant: vp?.pct ?? null,
      delta: p.pct !== null && vp?.pct != null ? round(vp.pct - p.pct, 1) : null,
    };
  }
  return {
    label: "Projection, not evidence",
    baseline_pct: round(b, 1),
    variant_pct: round(v, 1),
    delta_pts: round(delta, 1),
    by_pillar,
    relative_lift: { low: round(lift.low), mid: round(lift.mid), high: round(lift.high) },
    projected_rate: {
      baseline: baselineRate,
      low: round(baselineRate * (1 + lift.low), 4),
      mid: round(baselineRate * (1 + lift.mid), 4),
      high: round(baselineRate * (1 + lift.high), 4),
    },
    assumptions: { ...A, baseline_rate: baselineRate },
  };
}
