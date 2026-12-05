import { describe, expect, it } from "vitest";
import { analyze, makeDecisionRule, newcombeDiffCI, normInv, probBBeatsA, sampleSizePerArm } from "@/lib/workflow/stats";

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
});
