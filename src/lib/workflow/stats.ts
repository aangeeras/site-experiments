// A/B statistics. Pure functions, unit tested against known values.

export type ArmCounts = { exposures: number; conversions: number };

export type DecisionRule = {
  metric: string; // human description, e.g. 'Visitors who click "Book a demo" / visitors exposed'
  conversion_event: string; // e.g. 'click on [b12] "Book a demo"'
  prob_threshold: number; // ship B if P(B>A) ≥ this
  baseline_rate: number; // assumed control conversion rate for sizing
  mde_relative: number; // minimum detectable relative lift, e.g. 0.3 = +30%
  power: number; // e.g. 0.8
  alpha: number; // two-sided, e.g. 0.05
  n_min_per_arm: number; // derived from the above
  prior: "beta(1,1)";
};

// ---------- special functions ----------
function logGamma(x: number): number {
  // Lanczos approximation (g=7, n=9), accurate to ~1e-15 for x > 0.
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
    12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

function logBeta(a: number, b: number): number {
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

/** Standard normal CDF (Abramowitz-Stegun 7.1.26 via erf). */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z / Math.SQRT2));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Inverse standard normal (Acklam's algorithm). */
export function normInv(p: number): number {
  if (p <= 0 || p >= 1) throw new Error("p must be in (0,1)");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -normInv(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/**
 * P(pB > pA) with Beta(1,1) priors. Exact closed form (Evan Miller) when B's
 * success count is small enough to sum; otherwise a normal approximation of
 * the two Beta posteriors (excellent at the sample sizes where the sum is slow).
 */
export function probBBeatsA(A: ArmCounts, B: ArmCounts): number {
  const aA = A.conversions + 1;
  const bA = A.exposures - A.conversions + 1;
  const aB = B.conversions + 1;
  const bB = B.exposures - B.conversions + 1;
  if (aB <= 3000) {
    let total = 0;
    for (let i = 0; i < aB; i++) {
      total += Math.exp(logBeta(aA + i, bA + bB) - Math.log(bB + i) - logBeta(1 + i, bB) - logBeta(aA, bA));
    }
    return Math.min(1, Math.max(0, total));
  }
  const mean = (a: number, b: number) => a / (a + b);
  const v = (a: number, b: number) => (a * b) / ((a + b) ** 2 * (a + b + 1));
  const z = (mean(aB, bB) - mean(aA, bA)) / Math.sqrt(v(aA, bA) + v(aB, bB));
  return normCdf(z);
}

function wilson(x: number, n: number, z: number): [number, number] {
  if (n === 0) return [0, 1];
  const p = x / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Newcombe hybrid-score CI for pB - pA (method 10). */
export function newcombeDiffCI(A: ArmCounts, B: ArmCounts, conf = 0.95): [number, number] {
  const z = normInv(1 - (1 - conf) / 2);
  const pA = A.exposures ? A.conversions / A.exposures : 0;
  const pB = B.exposures ? B.conversions / B.exposures : 0;
  const [lA, uA] = wilson(A.conversions, A.exposures, z);
  const [lB, uB] = wilson(B.conversions, B.exposures, z);
  const d = pB - pA;
  const lower = d - Math.sqrt((pB - lB) ** 2 + (uA - pA) ** 2);
  const upper = d + Math.sqrt((uB - pB) ** 2 + (pA - lA) ** 2);
  return [lower, upper];
}

/** Per-arm sample size for a two-proportion test (normal approximation). */
export function sampleSizePerArm(baseline: number, mdeRelative: number, alpha = 0.05, power = 0.8): number {
  const p1 = baseline;
  const p2 = baseline * (1 + mdeRelative);
  const za = normInv(1 - alpha / 2);
  const zb = normInv(power);
  const pbar = (p1 + p2) / 2;
  const n =
    (za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p2 - p1) ** 2;
  return Math.ceil(n);
}

export function makeDecisionRule(opts: {
  metric: string;
  conversion_event: string;
  baseline_rate?: number;
  mde_relative?: number;
}): DecisionRule {
  const baseline_rate = opts.baseline_rate ?? 0.05;
  const mde_relative = opts.mde_relative ?? 0.3;
  const alpha = 0.05;
  const power = 0.8;
  return {
    metric: opts.metric,
    conversion_event: opts.conversion_event,
    prob_threshold: 0.95,
    baseline_rate,
    mde_relative,
    power,
    alpha,
    n_min_per_arm: sampleSizePerArm(baseline_rate, mde_relative, alpha, power),
    prior: "beta(1,1)",
  };
}

export type Verdict = "ship_b" | "keep_a" | "inconclusive" | "insufficient_data";

export type Analysis = {
  A: ArmCounts & { rate: number };
  B: ArmCounts & { rate: number };
  diff: number;
  relative_lift: number | null;
  ci95: [number, number];
  p_b_better: number;
  verdict: Verdict;
  reason: string;
};

export function analyze(A: ArmCounts, B: ArmCounts, rule: DecisionRule): Analysis {
  const rA = A.exposures ? A.conversions / A.exposures : 0;
  const rB = B.exposures ? B.conversions / B.exposures : 0;
  const p = probBBeatsA(A, B);
  const ci = newcombeDiffCI(A, B);
  const enough = A.exposures >= rule.n_min_per_arm && B.exposures >= rule.n_min_per_arm;
  let verdict: Verdict;
  let reason: string;
  if (A.exposures === 0 || B.exposures === 0) {
    verdict = "insufficient_data";
    reason = "No exposures in at least one arm.";
  } else if (!enough) {
    verdict = "insufficient_data";
    reason = `Each arm needs at least ${rule.n_min_per_arm} exposed visitors (have A=${A.exposures}, B=${B.exposures}).`;
  } else if (p >= rule.prob_threshold) {
    verdict = "ship_b";
    reason = `P(B>A) = ${p.toFixed(3)} ≥ ${rule.prob_threshold} with ≥ ${rule.n_min_per_arm} per arm.`;
  } else if (1 - p >= rule.prob_threshold) {
    verdict = "keep_a";
    reason = `P(A>B) = ${(1 - p).toFixed(3)} ≥ ${rule.prob_threshold}.`;
  } else {
    verdict = "inconclusive";
    reason = `P(B>A) = ${p.toFixed(3)} is between ${(1 - rule.prob_threshold).toFixed(2)} and ${rule.prob_threshold}.`;
  }
  return {
    A: { ...A, rate: rA },
    B: { ...B, rate: rB },
    diff: rB - rA,
    relative_lift: rA > 0 ? (rB - rA) / rA : null,
    ci95: ci,
    p_b_better: p,
    verdict,
    reason,
  };
}
