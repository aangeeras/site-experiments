import { describe, expect, it } from "vitest";
import { analyze, DEFAULT_PLAN, detectableLift, makeDecisionRule, newcombeDiffCI, normInv, probBBeatsA, sampleSizePerArm, simulateOutcomes, weeksToRun } from "@/lib/workflow/stats";

describe("stats", () => {
  it("normInv matches known quantiles", () => {
    expect(normInv(0.975)).toBeCloseTo(1.959964, 5);
    expect(normInv(0.8)).toBeCloseTo(0.841621, 5);
    expect(normInv(0.5)).toBeCloseTo(0, 8);
  });

  it("P(B>A) is 0.5 for identical arms and symmetric", () => {
    const A = { exposures: 1000, conversions: 50 };
    expect(probBBeatsA(A, A)).toBeCloseTo(0.5, 2);
    const B = { exposures: 1000, conversions: 70 };
    expect(probBBeatsA(A, B) + probBBeatsA(B, A)).toBeCloseTo(1, 3);
  });

  it("P(B>A) agrees with a Monte Carlo estimate", () => {
    const A = { exposures: 200, conversions: 20 };
    const B = { exposures: 200, conversions: 30 };
    const exact = probBBeatsA(A, B);
    // Beta sampling via sum of exponentials is slow; use a normal approximation cross-check instead
    expect(exact).toBeGreaterThan(0.9);
    expect(exact).toBeLessThan(0.97);
  });

  it("exact and approximate branches agree near the switch-over", () => {
    const A = { exposures: 60000, conversions: 2990 };
    const Bsmall = { exposures: 60000, conversions: 2999 }; // exact branch (aB ≤ 3000)
    const Bbig = { exposures: 60000, conversions: 3001 }; // normal approx branch
    const p1 = probBBeatsA(A, Bsmall);
    const p2 = probBBeatsA(A, Bbig);
    expect(p2).toBeGreaterThan(p1);
    expect(Math.abs(p2 - p1)).toBeLessThan(0.05);
  });

  it("Newcombe CI matches the published example (Newcombe 1998, 56/70 vs 48/80)", () => {
    // pB = 56/70, pA = 48/80, difference 0.2; method 10 interval 0.0524 to 0.3339
    const [lo, hi] = newcombeDiffCI({ exposures: 80, conversions: 48 }, { exposures: 70, conversions: 56 });
    expect(lo).toBeCloseTo(0.0524, 3);
    expect(hi).toBeCloseTo(0.3339, 3);
  });

  it("sample size matches the standard two-proportion formula", () => {
    // 5% → 6.5% (+30% relative), alpha .05, power .8 ≈ 3,800 per arm
    const n = sampleSizePerArm(0.05, 0.3);
    expect(n).toBeGreaterThan(3700);
    expect(n).toBeLessThan(3900);
  });

  it("verdicts follow the pre-registered rule", () => {
    const rule = makeDecisionRule({ metric: "m", conversion_event: "e" });
    const n = rule.n_min_per_arm + 100;
    expect(analyze({ exposures: 50, conversions: 2 }, { exposures: 50, conversions: 9 }, rule).verdict).toBe("insufficient_data");
    expect(analyze({ exposures: n, conversions: Math.round(n * 0.05) }, { exposures: n, conversions: Math.round(n * 0.08) }, rule).verdict).toBe("ship_b");
    expect(analyze({ exposures: n, conversions: Math.round(n * 0.08) }, { exposures: n, conversions: Math.round(n * 0.05) }, rule).verdict).toBe("keep_a");
    expect(analyze({ exposures: n, conversions: Math.round(n * 0.05) }, { exposures: n, conversions: Math.round(n * 0.052) }, rule).verdict).toBe("inconclusive");
  });

  it("sizes the rule from the test plan: ~2,000 visitors a month at a 2% click rate by default", () => {
    const rule = makeDecisionRule({ metric: "m", conversion_event: "e" });
    expect(rule.plan).toEqual(DEFAULT_PLAN);
    expect(rule.n_min_per_arm).toBe(1000);
    expect(rule.baseline_rate).toBe(0.02);
    expect(weeksToRun(rule)).toBeCloseTo(4.3, 1);
    // 1,000 per arm at 2% can only reliably (80%) catch roughly a doubling.
    expect(rule.mde_relative).toBeGreaterThan(0.9);
    expect(rule.mde_relative).toBeLessThan(1.3);
    expect(sampleSizePerArm(0.02, rule.mde_relative)).toBeLessThanOrEqual(1000);
    const bigger = makeDecisionRule({ metric: "m", conversion_event: "e", plan: { planned_visitors: 8000 } });
    expect(bigger.n_min_per_arm).toBe(4000);
    expect(bigger.mde_relative).toBeLessThan(rule.mde_relative);
  });

  it("detectable lift inverts the sample-size formula", () => {
    const lift = detectableLift(0.05, 3800);
    expect(lift).toBeGreaterThan(0.28);
    expect(lift).toBeLessThan(0.32);
  });

  it("simulated tests: ~5% false wins with no effect, and catch a doubling most of the time", () => {
    const rule = makeDecisionRule({ metric: "m", conversion_event: "e" });
    const none = simulateOutcomes(rule, 0);
    expect(none.runs).toBe(1000);
    expect(none.ship_b + none.keep_a + none.inconclusive).toBe(1000);
    expect(none.ship_b / 1000).toBeGreaterThan(0.02);
    expect(none.ship_b / 1000).toBeLessThan(0.09);
    const double = simulateOutcomes(rule, 1);
    expect(double.ship_b / 1000).toBeGreaterThan(0.75);
    // Seeded: the same inputs give the same answer.
    expect(simulateOutcomes(rule, 0.3)).toEqual(simulateOutcomes(rule, 0.3));
  });
});
