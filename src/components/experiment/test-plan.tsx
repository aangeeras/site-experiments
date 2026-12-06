"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { analyze, makeDecisionRule, mulberry32, sampleSizePerArm, simulateOutcomes, weeksToRun, type ArmCounts, type DecisionRule, type TestPlan } from "@/lib/workflow/stats";
import { scenarioFor } from "@/lib/workflow/simulate";

// The A/B test's plan and its simulation. The plan (expected traffic, assumed
// baseline click rate, visitors to collect) sizes the pre-registered decision
// rule and is locked by approval. Simulations run the planned test many times
// on simulated visitors, with the real decision rule, and are always labelled
// as simulated: they show what the test can and can't detect, never evidence.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const pct = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
const num = (x: number) => x.toLocaleString("en-US");
const LIFTS = [0, 0.3, 0.6, 1];

function planOf(rule: DecisionRule): TestPlan {
  return rule.plan ?? { monthly_visitors: 0, planned_visitors: rule.n_min_per_arm * 2, baseline_rate: rule.baseline_rate };
}

function weeksText(rule: DecisionRule): string {
  const w = weeksToRun(rule);
  if (w === null) return "";
  return w < 2 ? `about ${Math.max(1, Math.round(w * 7))} days` : w < 9 ? `about ${Math.round(w)} weeks` : `about ${Math.round(w / 4.345)} months`;
}

/** How often the planned test returns each verdict, for a few true effects of B. */
export function OddsTable({ rule, lifts = LIFTS }: { rule: DecisionRule; lifts?: number[] }) {
  const rows = useMemo(() => lifts.map((l) => ({ l, o: simulateOutcomes(rule, l) })), [rule, lifts]);
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted-foreground">
        <tr>
          <th className="py-1 pr-3 font-medium">If B truly changes clicks by</th>
          <th className="py-1 pr-3 font-medium">Test says “ship B”</th>
          <th className="py-1 pr-3 font-medium">Inconclusive</th>
          <th className="py-1 font-medium">Test says “keep A”</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ l, o }) => (
          <tr key={l} className="border-t border-border">
            <td className="py-1.5 pr-3">{l === 0 ? "No change" : `+${pct(l)}`}</td>
            <td className={cn("py-1.5 pr-3 tabular-nums", l === 0 ? "text-destructive" : o.ship_b >= 800 && "font-semibold text-emerald-700")}>
              {pct(o.ship_b / o.runs)}
              {l === 0 && " (a false win)"}
            </td>
            <td className="py-1.5 pr-3 tabular-nums">{pct(o.inconclusive / o.runs)}</td>
            <td className="py-1.5 tabular-nums">{pct(o.keep_a / o.runs)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Picks({ value, options, onPick, fmt }: { value: number; options: number[]; onPick: (v: number) => void; fmt: (v: number) => string }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onPick(o)}
          className={cn("rounded-full border px-2.5 py-0.5 text-xs", value === o ? "border-foreground/40 bg-muted font-medium" : "border-border hover:bg-muted")}
        >
          {fmt(o)}
        </button>
      ))}
    </div>
  );
}

/** Step 4: the pre-registered rule in plain words; editable until approval. */
export function TestPlanPanel({ exp, editable, onSave }: { exp: Any; editable: boolean; onSave: (plan: TestPlan) => Promise<unknown> }) {
  const rule = exp.decision_rule as DecisionRule;
  const [draft, setDraft] = useState<TestPlan>(() => planOf(rule));
  const [busy, setBusy] = useState(false);
  const shown = useMemo(
    () => (editable ? makeDecisionRule({ metric: rule.metric, conversion_event: rule.conversion_event, plan: draft }) : rule),
    [editable, draft, rule]
  );
  const changed = JSON.stringify(draft) !== JSON.stringify(planOf(rule));
  const monthly = draft.monthly_visitors || 2000;

  return (
    <div className="space-y-3 rounded-lg border border-border p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg">Test plan and decision rule {editable ? "(set it before you approve)" : "(locked by approval)"}</h3>
      </div>
      <p>
        <b>What counts:</b> {rule.conversion_event}. <b>Metric:</b> {rule.metric}.
      </p>
      <p>
        <b>Rule:</b> collect <b>{num(shown.n_min_per_arm * 2)} visitors</b> ({num(shown.n_min_per_arm)} per version), then decide once: ship B if P(B beats A) ≥{" "}
        {shown.prob_threshold}, keep A if P(A beats B) ≥ {shown.prob_threshold}, otherwise inconclusive.
        {shown.plan?.monthly_visitors ? (
          <>
            {" "}
            At {num(shown.plan.monthly_visitors)} visitors a month, real traffic takes <b>{weeksText(shown)}</b> to reach that.
          </>
        ) : null}{" "}
        With {pct(shown.baseline_rate, 1)} of visitors clicking today, it reliably (8 times in 10) catches B lifting clicks by <b>+{pct(shown.mde_relative)}</b> or more.
      </p>
      <p className="text-xs text-muted-foreground">
        The visitor count is how much evidence the test collects before it gives its one verdict, not a wait you have to sit through: simulated runs finish instantly, and you can stop a real
        test at any time. Defaults come from comparable B2B pages without internal analytics: about 2,000 visitors a month and about 2% clicking the CTA.
      </p>

      {editable && (
        <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-3">
          <label className="space-y-1 text-xs">
            <span className="font-medium">Visitors a month (expected)</span>
            <input
              type="number"
              min={100}
              value={draft.monthly_visitors}
              onChange={(e) => setDraft((d) => ({ ...d, monthly_visitors: Math.max(100, Number(e.target.value) || 0) }))}
              className="w-full rounded border border-border bg-background px-2 py-1 text-sm"
            />
            <Picks value={draft.monthly_visitors} options={[1500, 2000, 3000]} onPick={(v) => setDraft((d) => ({ ...d, monthly_visitors: v }))} fmt={num} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium">Share clicking the CTA today (assumed)</span>
            <input
              type="number"
              step={0.5}
              min={0.1}
              max={50}
              value={Math.round(draft.baseline_rate * 1000) / 10}
              onChange={(e) => setDraft((d) => ({ ...d, baseline_rate: Math.min(0.5, Math.max(0.001, (Number(e.target.value) || 0) / 100)) }))}
              className="w-full rounded border border-border bg-background px-2 py-1 text-sm"
            />
            <Picks value={draft.baseline_rate} options={[0.01, 0.02, 0.03]} onPick={(v) => setDraft((d) => ({ ...d, baseline_rate: v }))} fmt={(v) => pct(v)} />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium">Visitors to collect before deciding</span>
            <input
              type="number"
              min={200}
              step={100}
              value={draft.planned_visitors}
              onChange={(e) => setDraft((d) => ({ ...d, planned_visitors: Math.max(200, Number(e.target.value) || 0) }))}
              className="w-full rounded border border-border bg-background px-2 py-1 text-sm"
            />
            <Picks
              value={draft.planned_visitors}
              options={[Math.round(monthly / 2), monthly, monthly * 2]}
              onPick={(v) => setDraft((d) => ({ ...d, planned_visitors: v }))}
              fmt={(v) => `${num(v)} (${v === monthly ? "~1 month" : v < monthly ? "~2 weeks" : "~2 months"})`}
            />
          </label>
        </div>
      )}

      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">
          What this plan can detect: 1,000 simulated tests per row, using the real decision rule <span className="rounded border border-amber-500/60 px-1 text-[10px] uppercase text-amber-600">simulated</span>
        </div>
        <OddsTable rule={shown} />
      </div>

      {editable && (
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            disabled={!changed || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(draft);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Saving…" : "Save this plan"}
          </Button>
          <span className="text-xs text-muted-foreground">
            {changed ? "Not saved yet: approval uses the saved plan." : "Saved. Approving locks it."}
          </span>
        </div>
      )}
    </div>
  );
}

function Bar({ value, target, tone }: { value: number; target: number; tone: "A" | "B" }) {
  const p = target ? Math.min(1, value / target) : 0;
  return (
    <div className="h-2.5 w-full rounded-full bg-muted">
      <div className={cn("h-2.5 rounded-full", tone === "A" ? "bg-red-400" : "bg-sky-500")} style={{ width: `${p * 100}%` }} />
    </div>
  );
}

/** Step 6: progress of the real test, and the labelled simulations. */
export function TestRunPanel({
  exp,
  realRow,
  busy,
  onSimulate,
}: {
  exp: Any;
  realRow: Any | null;
  busy: string | null;
  onSimulate: (scenario: "clear" | "inconclusive") => void;
}) {
  const rule = exp.decision_rule as DecisionRule;
  const target = rule.n_min_per_arm;
  const A = realRow?.analysis.A ?? { exposures: 0, conversions: 0 };
  const B = realRow?.analysis.B ?? { exposures: 0, conversions: 0 };
  const done = Math.min(A.exposures, B.exposures) >= target;
  const [lift, setLift] = useState(0.6);
  const clear = scenarioFor("clear", rule);
  const inconclusive = scenarioFor("inconclusive", rule);

  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg">Real visitors</h3>
          <span className="text-xs text-muted-foreground">
            {done ? "Target reached: the verdict is final." : `Target: ${num(target)} per version${weeksToRun(rule) ? ` (${weeksText(rule)} of real traffic)` : ""}`}
          </span>
        </div>
        {(["A", "B"] as const).map((arm) => {
          const c = arm === "A" ? A : B;
          return (
            <div key={arm} className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-sm">
              <span>{arm === "A" ? "A · current" : "B · new"}</span>
              <Bar value={c.exposures} target={target} tone={arm} />
              <span className="tabular-nums text-muted-foreground">
                {num(c.exposures)} / {num(target)} visitors · {num(c.conversions)} clicks
              </span>
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">
          Only people who open the sandbox link count; each is shown A or B at random and keeps it. Nothing sends traffic there automatically: share the link (an ad, an email, a link from the
          real page). Until the target is reached the result reads “not enough data”; you can stop the test at any time.
        </p>
      </div>

      <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg">Simulate this test</h3>
          <span className="rounded border border-amber-500/60 px-1.5 py-0.5 text-[10px] font-medium uppercase text-amber-700">simulated, not evidence</span>
        </div>
        <p className="text-sm">
          What would this test say if B truly changed clicks by{" "}
          <select value={lift} onChange={(e) => setLift(Number(e.target.value))} className="rounded border border-border bg-background px-1 py-0.5">
            {[0, 0.15, 0.3, 0.6, 1, 1.5].map((l) => (
              <option key={l} value={l}>
                {l === 0 ? "nothing" : `+${pct(l)}`}
              </option>
            ))}
          </select>
          ? Running the planned test 1,000 times on simulated visitors ({num(target * 2)} each, {pct(rule.baseline_rate, 1)} clicking today):
        </p>
        <OddsTable rule={rule} lifts={[lift]} />
        <div className="space-y-2 border-t border-amber-500/30 pt-3">
          <p className="text-sm">
            <b>Example datasets</b>, to see the whole flow (findings, verdict, rollout) end to end. Stored apart from real visitors, labelled, and never counted as evidence.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={!!busy} onClick={() => onSimulate("clear")}>
              {busy === "sim-clear" ? "Simulating…" : `Add: clear win (B truly +${pct(clear.lift)})`}
            </Button>
            <Button variant="outline" size="sm" disabled={!!busy} onClick={() => onSimulate("inconclusive")}>
              {busy === "sim-inc" ? "Simulating…" : `Add: inconclusive (B truly +${pct(inconclusive.lift)})`}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Each uses {num(clear.visitors)} simulated visitors, split by the real assignment, with {pct(rule.baseline_rate, 1)} clicking A. The results appear in Findings below.
          </p>
        </div>
      </div>
    </div>
  );
}

type Proj = { relative_lift: { low: number; mid: number; high: number } } | null | undefined;

/**
 * A month of the plan's visitors on each version, each version getting all of
 * them (no split): expected next-step clicks and a 95% range, from the
 * assumed baseline (A) and the checklist projections (B, C). A projection,
 * not evidence.
 */
export function SimulatedMonth({
  rule,
  projB,
  projC,
  industry,
  plain = false,
}: {
  rule: DecisionRule;
  projB: Proj;
  projC: Proj;
  industry: string | null;
  /** Step 6 of the Before / After v1 / After v2 layout: those names, no box or title of its own. */
  plain?: boolean;
}) {
  const visitors = rule.plan?.monthly_visitors || rule.n_min_per_arm * 2;
  const p = rule.baseline_rate;
  const row = (name: string, lift: { low: number; mid: number; high: number } | null, note: string) => {
    const lo = p * (1 + (lift?.low ?? 0));
    const mid = p * (1 + (lift?.mid ?? 0));
    const hi = p * (1 + (lift?.high ?? 0));
    const noise = (r: number) => 1.96 * Math.sqrt(visitors * r * (1 - r));
    return {
      name,
      note,
      rate: mid,
      clicks: Math.round(visitors * mid),
      low: Math.max(0, Math.round(visitors * lo - noise(lo))),
      high: Math.round(visitors * hi + noise(hi)),
    };
  };
  const n = plain ? { a: "Before", b: "After v1 · all industries", c: `After v2 · ${industry ?? "one persona"}`, vs: "Before" } : { a: "A · current page", b: "B · all industries (tested)", c: `C · ${industry ?? "one industry"} (proposal)`, vs: "A" };
  const rows = [
    row(n.a, null, `assumed: ${pct(p, 1)} take a next step today`),
    ...(projB ? [row(n.b, projB.relative_lift, `estimated ${projB.relative_lift.mid >= 0 ? "+" : ""}${pct(projB.relative_lift.mid)} vs ${n.vs}`)] : []),
    ...(projC ? [row(n.c, projC.relative_lift, `estimated ${projC.relative_lift.mid >= 0 ? "+" : ""}${pct(projC.relative_lift.mid)} vs ${n.vs}`)] : []),
  ];
  if (plain) {
    return (
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 font-medium"></th>
            <th className="py-1 pr-3 font-medium">Out of {num(visitors)} visitors</th>
            <th className="py-1 pr-3 font-medium">Likely range</th>
            <th className="py-1 font-medium">Basis</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-border">
              <td className="py-1.5 pr-3">{r.name}</td>
              <td className="py-1.5 pr-3 tabular-nums">
                <b>{num(r.clicks)}</b> click a next step <span className="text-xs text-muted-foreground">({pct(r.rate, 1)})</span>
              </td>
              <td className="py-1.5 pr-3 tabular-nums">
                {num(r.low)}–{num(r.high)}
              </td>
              <td className="py-1.5 text-xs text-muted-foreground">{r.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg">A simulated month</h3>
        <span className="rounded border border-amber-500/60 px-1.5 py-0.5 text-[10px] font-medium uppercase text-amber-700">simulated · projection, not evidence</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Each version gets the page&apos;s usual {num(visitors)} visitors on its own (no split). Click rates for B and C come from re-scoring their copy with the same checklist as the teardown,
        turned into a rate by an assumed lift per checklist point. The real answer comes only from the A/B test.
      </p>
      <table className="w-full">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 font-medium">Version</th>
            <th className="py-1 pr-3 font-medium">Visitors</th>
            <th className="py-1 pr-3 font-medium">Expected next-step clicks</th>
            <th className="py-1 pr-3 font-medium">95% range</th>
            <th className="py-1 font-medium">Basis</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-border">
              <td className="py-1.5 pr-3">{r.name}</td>
              <td className="py-1.5 pr-3 tabular-nums">{num(visitors)}</td>
              <td className="py-1.5 pr-3 tabular-nums">
                {num(r.clicks)} <span className="text-xs text-muted-foreground">({pct(r.rate, 1)})</span>
              </td>
              <td className="py-1.5 pr-3 tabular-nums">
                {num(r.low)}–{num(r.high)}
              </td>
              <td className="py-1.5 text-xs text-muted-foreground">{r.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "How big a difference can this test catch?", in one line plus the odds table. */
export function DetectionNote({ rule }: { rule: DecisionRule }) {
  const at60 = useMemo(() => simulateOutcomes(rule, 0.6), [rule]);
  const n = rule.n_min_per_arm;
  return (
    <details className="rounded-lg border border-border">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">
        How big a difference can this test catch?{" "}
        <span className="font-normal text-muted-foreground">
          With {num(n)} visitors per version, it reliably catches only about +{pct(rule.mde_relative)} or more; even +60% is caught {pct(at60.ship_b / at60.runs)} of the time.
        </span>
      </summary>
      <div className="space-y-2 border-t border-border p-3">
        <p className="text-xs text-muted-foreground">Each row runs the planned test 1,000 times on simulated visitors ({pct(rule.baseline_rate, 1)} clicking today), with the same decision rule.</p>
        <OddsTable rule={rule} lifts={[0, 0.1, 0.3, 0.6, 1]} />
      </div>
    </details>
  );
}

type Counts = { A: ArmCounts; B: ArmCounts };
const TICKS = 40;
const TICK_MS = 150;

/**
 * Step 7: the A/B test, run on simulated visitors you can watch. Pick what
 * After v1 is "truly" like; visitors arrive, each is shown Before or After v1
 * at random, some click; at the end the pre-registered decision rule gives its
 * verdict. Runs in the browser and stores nothing: it shows how the test and
 * the rule behave, not how the page performs.
 */
export function PracticeRun({ rule }: { rule: DecisionRule }) {
  const clear = scenarioFor("clear", rule).lift;
  const choices = [
    { key: "clear", label: `Clearly better (+${pct(clear)})`, lift: clear },
    { key: "bit", label: "A bit better (+10%)", lift: 0.1 },
    { key: "same", label: "No different", lift: 0 },
    { key: "worse", label: "Worse (−20%)", lift: -0.2 },
  ];
  const [pick, setPick] = useState(1);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [tick, setTick] = useState(0);
  const [running, setRunning] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const total = rule.n_min_per_arm * 2;
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  function run() {
    if (timer.current) clearInterval(timer.current);
    const rand = mulberry32(Date.now() % 2147483647);
    const pA = rule.baseline_rate;
    const pB = Math.max(0, Math.min(1, pA * (1 + choices[pick].lift)));
    const c: Counts = { A: { exposures: 0, conversions: 0 }, B: { exposures: 0, conversions: 0 } };
    let k = 0;
    setRunning(true);
    setTick(0);
    setCounts({ A: { ...c.A }, B: { ...c.B } });
    timer.current = setInterval(() => {
      k++;
      const upTo = Math.round((total * k) / TICKS);
      for (let v = c.A.exposures + c.B.exposures; v < upTo; v++) {
        // Each visitor gets one version at random and keeps it, as in the real test.
        if (rand() < 0.5) {
          c.A.exposures++;
          if (rand() < pA) c.A.conversions++;
        } else {
          c.B.exposures++;
          if (rand() < pB) c.B.conversions++;
        }
      }
      setCounts({ A: { ...c.A }, B: { ...c.B } });
      setTick(k);
      if (k >= TICKS) {
        if (timer.current) clearInterval(timer.current);
        setRunning(false);
      }
    }, TICK_MS);
  }

  const finished = !!counts && tick >= TICKS && !running;
  // The rule needs its full sample per version; random splits are rarely exactly even, so judge the run as planned.
  const result = finished && counts ? analyze(counts.A, counts.B, { ...rule, n_min_per_arm: Math.min(rule.n_min_per_arm, counts.A.exposures, counts.B.exposures) }) : null;
  const rate = (c: ArmCounts) => (c.exposures ? c.conversions / c.exposures : 0);
  const lift = choices[pick].lift;
  const needed = lift > 0 ? sampleSizePerArm(rule.baseline_rate, lift) : null;

  return (
    <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
      <div className="font-semibold">1. Pick what After v1 is “truly” like</div>
      <div className="flex flex-wrap gap-2">
        {choices.map((c, i) => (
          <button
            key={c.key}
            type="button"
            disabled={running}
            onClick={() => {
              setPick(i);
              setCounts(null);
            }}
            className={cn("rounded-full border px-3 py-1", pick === i ? "border-foreground bg-background font-semibold ring-1 ring-foreground" : "border-border bg-background hover:bg-muted")}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={run} disabled={running}>
          ▶ {counts ? "Run again" : `Run with ${num(total)} simulated visitors`}
        </Button>
        <span className="text-muted-foreground">
          Before gets {pct(rule.baseline_rate, 1)} clicking (your assumed rate today); each visitor sees one version at random and keeps it.
        </span>
      </div>

      {counts && (
        <div className="space-y-2">
          <div className="font-semibold">
            2. {running ? "Running…" : "Done:"} {num(counts.A.exposures + counts.B.exposures)} of {num(total)} visitors
          </div>
          {(["A", "B"] as const).map((arm) => {
            const c = counts[arm];
            return (
              <div key={arm} className="grid grid-cols-[8rem_1fr_15rem] items-center gap-3">
                <span>{arm === "A" ? "Before (A)" : "After v1 (B)"}</span>
                <div className="h-2.5 w-full rounded-full bg-muted">
                  <div className={cn("h-2.5 rounded-full transition-[width]", arm === "A" ? "bg-red-400" : "bg-emerald-500")} style={{ width: `${Math.min(100, (c.exposures / (total / 2)) * 100)}%` }} />
                </div>
                <span className="tabular-nums text-muted-foreground">
                  {num(c.exposures)} visitors · <b className="text-foreground">{num(c.conversions)}</b> clicks ({pct(rate(c), 1)})
                </span>
              </div>
            );
          })}
        </div>
      )}

      {result && counts && (
        <div
          className={cn(
            "rounded-lg border p-3",
            result.verdict === "ship_b" ? "border-emerald-300 bg-emerald-50" : result.verdict === "keep_a" ? "border-red-300 bg-red-50" : "border-amber-300 bg-amber-50"
          )}
        >
          <div className="text-base font-semibold">
            3. Result:{" "}
            {result.verdict === "ship_b" ? "After v1 wins." : result.verdict === "keep_a" ? "Before wins: keep your page." : "Can't tell yet: keep your page until there's proof."}
          </div>
          <p className="mt-1">
            After v1 got {pct(rate(counts.B), 1)} vs {pct(rate(counts.A), 1)} for Before; the chance After v1 is truly better is {pct(result.p_b_better)}. The decision rule (fixed before
            approval) needs {pct(rule.prob_threshold)} to call a winner.
            {result.verdict !== "ship_b" && needed && lift > 0 && (
              <> A {pct(lift)} lift is too small to prove with {num(total)} visitors; it would need about {num(needed)} per version.</>
            )}
            {lift === 0 && result.verdict === "ship_b" && <> This is a false win: After v1 was set to be no different, and chance alone made it look better.</>}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Simulated: nothing is stored or counted. Run it again and the numbers change, the way real traffic would.</p>
        </div>
      )}
    </div>
  );
}
