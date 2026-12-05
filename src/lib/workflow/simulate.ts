import type { SupabaseClient } from "@supabase/supabase-js";
import { armFor } from "./assign";

// Labelled synthetic traffic. Uses the real assignment function, stores every
// row with source='synthetic' and the scenario name, and uses a seeded PRNG so
// a scenario always produces the same data. Never mixed with real traffic.

export const SCENARIOS = {
  clear: {
    label: "SYNTHETIC: clear win for B",
    visitors: 9000,
    true_rate: { A: 0.05, B: 0.08 },
    seed: 1,
    expect: "ship_b",
  },
  inconclusive: {
    label: "SYNTHETIC: inconclusive (small true lift)",
    visitors: 9000,
    true_rate: { A: 0.05, B: 0.054 },
    seed: 2,
    expect: "inconclusive",
  },
} as const;
export type ScenarioName = keyof typeof SCENARIOS;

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

export async function simulateScenario(db: SupabaseClient, experimentId: string, name: ScenarioName) {
  const s = SCENARIOS[name];
  // Re-running a scenario replaces its rows (idempotent).
  await db.from("events").delete().eq("experiment_id", experimentId).eq("source", "synthetic").eq("scenario", name);
  await db.from("assignments").delete().eq("experiment_id", experimentId).eq("source", "synthetic").eq("scenario", name);

  // Visitors are split by the real assignment function. Conversions are then
  // allocated so each arm's observed rate equals its target rate (rounded),
  // to a seeded-random subset of that arm's visitors. Pure Bernoulli draws
  // made the outcome depend on the experiment id, so a scenario labelled
  // "inconclusive" could come out as a win; this way it always demonstrates
  // the outcome it is labelled with.
  const rand = mulberry32(s.seed);
  const assignments: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  const byArm: Record<"A" | "B", string[]> = { A: [], B: [] };
  for (let i = 0; i < s.visitors; i++) {
    const visitor_id = `syn-${name}-${i}`;
    const arm = armFor(experimentId, visitor_id);
    byArm[arm].push(visitor_id);
    assignments.push({ experiment_id: experimentId, visitor_id, arm, source: "synthetic", scenario: name });
    events.push({ experiment_id: experimentId, visitor_id, arm, type: "exposure", source: "synthetic", scenario: name });
  }
  for (const arm of ["A", "B"] as const) {
    const ids = [...byArm[arm]];
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    const k = Math.round(ids.length * s.true_rate[arm]);
    for (const visitor_id of ids.slice(0, k)) {
      events.push({ experiment_id: experimentId, visitor_id, arm, type: "conversion", source: "synthetic", scenario: name });
    }
  }
  for (const [table, rows] of [["assignments", assignments], ["events", events]] as const) {
    for (let i = 0; i < rows.length; i += 1000) {
      const { error } = await db.from(table).insert(rows.slice(i, i + 1000));
      if (error) throw new Error(`${table} insert failed: ${error.message}`);
    }
  }
  return { scenario: name, label: s.label, visitors: s.visitors, true_rate: s.true_rate, expect: s.expect };
}
