import type { SupabaseClient } from "@supabase/supabase-js";
import { armFor } from "./assign";
import { detectableLift, type DecisionRule } from "./stats";

// Labelled synthetic traffic. Uses the real assignment function, stores every
// row with source='synthetic' and the scenario name, and uses a seeded PRNG so
// a scenario always produces the same data. Never mixed with real traffic.
// Sized from the experiment's test plan (see scenarioFor).

export const SCENARIO_NAMES = ["clear", "inconclusive", "estimate"] as const;
export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export type Scenario = {
  label: string;
  visitors: number;
  true_rate: { A: number; B: number };
  lift: number;
  seed: number;
  expect: "ship_b" | "inconclusive" | "unknown";
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * The labelled synthetic runs, generated from the experiment's own test plan
 * (its planned visitors and baseline click rate) rather than fixed numbers:
 *  - clear: B's true lift is large enough that this many visitors catch it
 *    almost always (95% power), so the planned test shows a clear win;
 *  - inconclusive: B's true lift is a quarter of what this many visitors can
 *    detect, so the planned test can't tell A and B apart;
 *  - estimate: B's true lift is the checklist estimate (step "What we expect"):
 *    what the planned test would most likely say if that estimate is right.
 */
export function scenarioFor(name: ScenarioName, rule: DecisionRule, estimateLift?: number): Scenario {
  const n = rule.n_min_per_arm;
  const lift =
    name === "clear"
      ? detectableLift(rule.baseline_rate, n, rule.alpha, 0.95)
      : name === "inconclusive"
        ? Math.max(0.01, detectableLift(rule.baseline_rate, n, rule.alpha, 0.8) / 4)
        : (estimateLift ?? 0);
  const visitors = n * 2;
  const A = rule.baseline_rate;
  const B = Math.max(0, Math.min(1, A * (1 + lift)));
  const sign = lift >= 0 ? "+" : "";
  return {
    label:
      name === "clear"
        ? `SIMULATED: clear win (B truly +${pct(lift)}, ${visitors.toLocaleString("en-US")} visitors)`
        : name === "inconclusive"
          ? `SIMULATED: inconclusive (B truly +${pct(lift)}, ${visitors.toLocaleString("en-US")} visitors)`
          : estimateLift === undefined
            ? "SIMULATED: if our estimate is right"
            : `SIMULATED: if our estimate is right (B ${sign}${pct(lift)}, ${visitors.toLocaleString("en-US")} visitors)`,
    visitors,
    true_rate: { A, B },
    lift,
    seed: name === "clear" ? 1 : name === "inconclusive" ? 2 : (Date.now() % 2147483647) + 3,
    expect: name === "clear" ? "ship_b" : name === "inconclusive" ? "inconclusive" : "unknown",
  };
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One run, in visitor order: a = saw Before, didn't click; A = saw Before,
 * clicked; b / B the same for After v1. The screen plays it back.
 */
export type SimTrace = string;

export async function simulateScenario(db: SupabaseClient, experimentId: string, name: ScenarioName, rule: DecisionRule, opts: { estimateLift?: number } = {}) {
  const s = scenarioFor(name, rule, opts.estimateLift);
  // Re-running a scenario replaces its rows (idempotent).
  await db.from("events").delete().eq("experiment_id", experimentId).eq("source", "synthetic").eq("scenario", name);
  await db.from("assignments").delete().eq("experiment_id", experimentId).eq("source", "synthetic").eq("scenario", name);
  if (rule.conversion_targets) await db.from("engagement").delete().eq("experiment_id", experimentId).eq("source", "synthetic").eq("scenario", name);

  // Visitors are split by the real assignment function, and keep coming until
  // each version has had the planned number (the decision rule's minimum), as
  // a real test would run.
  //  - The examples (clear, inconclusive) then give each version exactly its
  //    set click rate, on a seeded-random subset of its visitors, so each one
  //    always demonstrates the outcome it is labelled with.
  //  - The estimate run rolls each visitor's click by chance at that version's
  //    rate (a new seed every run), so it shows what the test would most likely
  //    say, and changes a little each time, like real traffic.
  const rand = mulberry32(s.seed);
  const n = rule.n_min_per_arm;
  const assignments: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const engagement: Array<Record<string, unknown>> = [];
  const byArm: Record<"A" | "B", string[]> = { A: [], B: [] };
  const order: Array<{ visitor_id: string; arm: "A" | "B" }> = [];
  for (let i = 0; byArm.A.length < n || byArm.B.length < n; i++) {
    const visitor_id = `syn-${name}-${i}`;
    const arm = armFor(experimentId, visitor_id);
    byArm[arm].push(visitor_id);
    order.push({ visitor_id, arm });
    assignments.push({ experiment_id: experimentId, visitor_id, arm, source: "synthetic", scenario: name });
    events.push({ experiment_id: experimentId, visitor_id, arm, type: "exposure", source: "synthetic", scenario: name });
  }
  const clicked = new Set<string>();
  for (const arm of ["A", "B"] as const) {
    const ids = [...byArm[arm]];
    let converters: string[];
    if (name === "estimate") {
      converters = ids.filter(() => rand() < s.true_rate[arm]);
    } else {
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      converters = ids.slice(0, Math.round(ids.length * s.true_rate[arm]));
    }
    for (const visitor_id of converters) {
      clicked.add(visitor_id);
      events.push({ experiment_id: experimentId, visitor_id, arm, type: "conversion", source: "synthetic", scenario: name });
    }
    if (rule.conversion_targets) engagement.push(...syntheticEngagement(experimentId, name, arm, ids, new Set(converters), rand, s.expect));
  }
  for (const [table, rows] of [["assignments", assignments], ["events", events], ["engagement", engagement]] as const) {
    for (let i = 0; i < rows.length; i += 1000) {
      const { error } = await db.from(table).insert(rows.slice(i, i + 1000));
      if (error) throw new Error(`${table} insert failed: ${error.message}`);
    }
  }
  const trace: SimTrace = order.map((v) => (v.arm === "A" ? (clicked.has(v.visitor_id) ? "A" : "a") : clicked.has(v.visitor_id) ? "B" : "b")).join("");
  return { scenario: name, label: s.label, visitors: order.length, true_rate: s.true_rate, lift: s.lift, expect: s.expect, trace };
}

const SIM_SECTIONS = 8;

/**
 * Labelled synthetic engagement for the demo datasets (experiments that count
 * both next steps): how far each simulated visitor reads, and where and which
 * button each converter clicks. In the "clear" demo B holds readers a little
 * longer and sends more of them to sales; in "inconclusive" both read alike.
 * Illustrative only, like all synthetic data.
 */
function syntheticEngagement(
  experimentId: string,
  scenario: string,
  arm: "A" | "B",
  visitors: string[],
  converters: Set<string>,
  rand: () => number,
  expect: string
): Array<Record<string, unknown>> {
  const keep = arm === "B" && expect === "ship_b" ? 0.86 : 0.8; // chance of reading on to the next section
  const salesShare = arm === "B" && expect === "ship_b" ? 0.45 : 0.25;
  const rows: Array<Record<string, unknown>> = [];
  const base = { experiment_id: experimentId, arm, source: "synthetic", scenario };
  for (const visitor_id of visitors) {
    let reached = 0;
    while (reached < SIM_SECTIONS && (reached === 0 || rand() < keep)) {
      rows.push({ ...base, visitor_id, kind: "section", section: reached, label: `Section ${reached + 1} (simulated)`, cta_kind: "" });
      reached++;
    }
    if (converters.has(visitor_id)) {
      const section = Math.max(0, Math.min(reached - 1, Math.floor(rand() * reached)));
      rows.push({ ...base, visitor_id, kind: "click", section, label: `Section ${section + 1} (simulated)`, cta_kind: rand() < salesShare ? "sales" : "platform" });
    }
  }
  return rows;
}
