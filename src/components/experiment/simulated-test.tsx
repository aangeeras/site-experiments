"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { analyze, sampleSizePerArm, type Analysis, type DecisionRule } from "@/lib/workflow/stats";
import { scenarioFor, type ScenarioName } from "@/lib/workflow/simulate";

// Step 7, the simulated test: the A/B test run on pretend visitors, through the
// same assignment, recording and decision rule as the real test link. Three
// runs: "if our estimate is right" (After v1 at the checklist estimate, clicks
// rolled by chance) and the two labelled examples the assignment asks for (a
// clear win and a result too close to call, fixed so they always show that).
// Each run is saved, labelled simulated, played back visitor by visitor, and
// listed under the buttons. Then one download for the whole page, and the
// approval of the winner.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const PLAY_MS = 6000;
const STEPS = 60;
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const num = (x: number) => x.toLocaleString("en-US");
const times = (lift: number) => `${(Math.round((1 + lift) * 10) / 10).toString()}×`;

const NAMES: Record<ScenarioName, string> = {
  estimate: "If our estimate is right",
  clear: "Example: a clear win",
  inconclusive: "Example: too close to call",
};

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

/** The verdict in words, with the numbers behind it. */
export function verdictWords(a: Analysis, rule: DecisionRule): { title: string; tone: "win" | "lose" | "tie" | "none" } {
  switch (a.verdict) {
    case "ship_b":
      return { title: "After v1 wins", tone: "win" };
    case "keep_a":
      return { title: "Before wins: keep your page", tone: "lose" };
    case "inconclusive":
      return { title: "Can't tell yet: keep your page until there's proof", tone: "tie" };
    default:
      return { title: `Not enough visitors yet (needs ${num(rule.n_min_per_arm)} per version)`, tone: "none" };
  }
}

function Bar({ value, of, tone }: { value: number; of: number; tone: "A" | "B" }) {
  return (
    <div className="h-2.5 w-full rounded-full bg-muted">
      <div className={cn("h-2.5 rounded-full", tone === "A" ? "bg-red-400" : "bg-emerald-500")} style={{ width: `${Math.min(100, (value / Math.max(1, of)) * 100)}%` }} />
    </div>
  );
}

type Run = { name: ScenarioName; trace: string; lift: number };

export function SimulatedTest({ exp, rev, rows, live }: { exp: Any; rev: Any; rows: Any[]; live: boolean }) {
  const router = useRouter();
  const rule = exp.decision_rule as DecisionRule;
  const estimate: number | null = rev?.projection?.relative_lift?.mid ?? null;
  const [run, setRun] = useState<Run | null>(null);
  const [shown, setShown] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    []
  );

  const lifts: Record<ScenarioName, number | null> = {
    estimate,
    clear: scenarioFor("clear", rule).lift,
    inconclusive: scenarioFor("inconclusive", rule).lift,
  };
  const rateB = (l: number | null) => (l == null ? null : rule.baseline_rate * (1 + l));

  async function start(name: ScenarioName) {
    setErr(null);
    setBusy(name);
    try {
      const r = await post(`/api/experiments/${exp.id}/simulate`, { scenario: name });
      if (timer.current) clearInterval(timer.current);
      setRun({ name, trace: r.trace, lift: r.lift });
      setShown(0);
      let k = 0;
      timer.current = setInterval(() => {
        k++;
        setShown(Math.round((r.trace.length * k) / STEPS));
        if (k >= STEPS) {
          if (timer.current) clearInterval(timer.current);
          router.refresh();
        }
      }, PLAY_MS / STEPS);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function approveWinner() {
    setErr(null);
    setBusy("winner");
    try {
      if (exp.status === "active") await post(`/api/experiments/${exp.id}/decision`, { action: "stop" });
      if (exp.status === "active" || exp.status === "completed") await post(`/api/experiments/${exp.id}/decision`, { action: "request_rollout" });
      await post(`/api/experiments/${exp.id}/decision`, { action: "approve_rollout", content_hash: rev.content_hash, arm: "B" });
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // The run being played back: counts so far, and the last few visitors.
  const seen = run ? run.trace.slice(0, shown) : "";
  const count = (c: string) => [...seen].filter((x) => x === c).length;
  const A = { exposures: count("a") + count("A"), conversions: count("A") };
  const B = { exposures: count("b") + count("B"), conversions: count("B") };
  const playing = !!run && shown < run.trace.length;
  const done = !!run && !playing;
  const result = done ? analyze(A, B, rule) : null;
  const feed = [...seen].map((c, i) => ({ c, i })).slice(-4).reverse();

  const synthetic = rows.filter((r) => r.source === "synthetic");
  const real = rows.find((r) => r.source === "real");
  const hasWin = rows.some((r) => r.analysis.verdict === "ship_b");
  const decided = ["rolled_out", "rollout_rejected"].includes(exp.status);

  return (
    <div className="space-y-4 text-sm">
      <div className="rounded-lg border border-border bg-muted/30 p-3">
        <div className="font-semibold">How this works</div>
        <p className="mt-1">We send about {num(rule.n_min_per_arm * 2)} pretend visitors through the same test your real visitors would go through. Nobody opens the page: each visitor is a number the computer counts.</p>
        <ol className="mt-1 space-y-0.5">
          <li>① Each visitor is assigned Before or After v1 by the same rule as the real test link, and keeps it.</li>
          <li>
            ② Each one clicks a next step or doesn&apos;t, at that page&apos;s click rate: Before {pct(rule.baseline_rate)} (the rate assumed for today), After v1 depending on the run you pick.
          </li>
          <li>③ We count visitors and clicks until each page has had {num(rule.n_min_per_arm)} visitors; then the decision rule you approved says who won.</li>
        </ol>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {(["estimate", "clear", "inconclusive"] as const).map((name) => {
          const b = rateB(lifts[name]);
          const l = lifts[name];
          return (
            <button
              key={name}
              type="button"
              disabled={!live || !!busy || playing || (name === "estimate" && estimate == null)}
              onClick={() => start(name)}
              className={cn(
                "rounded-xl border p-3 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50",
                run?.name === name ? "border-foreground ring-1 ring-foreground" : "border-border"
              )}
            >
              <div className="flex items-center gap-2 font-semibold">
                <Play className="h-3.5 w-3.5" /> {busy === name ? "Starting…" : NAMES[name]}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {b == null || l == null
                  ? "Needs the estimate from step 6"
                  : name === "estimate"
                    ? `After v1 at ${pct(b)} (${l >= 0 ? "+" : ""}${pct(l, 0)}, the estimate in step 6). Clicks roll by chance, so each run differs a little.`
                    : `After v1 at ${pct(b)} (about ${times(l)} the clicks). An example, not a prediction: fixed so it always shows ${name === "clear" ? "a clear win" : "a result too close to call"}.`}
              </div>
            </button>
          );
        })}
      </div>
      {!live && <p className="text-muted-foreground">Available once you approve After v1 in step 5.</p>}
      {err && <p className="text-destructive">{err}</p>}

      {run && (
        <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
          <div className="font-semibold">
            {NAMES[run.name]}: {playing ? "running…" : "done:"} {num(A.exposures + B.exposures)} of {num(run.trace.length)} visitors
          </div>
          <div className="space-y-0.5 font-mono text-xs text-muted-foreground">
            {feed.map(({ c, i }) => (
              <div key={i}>
                Visitor {num(i + 1)} → shown {c.toLowerCase() === "a" ? "Before" : "After v1"} → {c === "A" || c === "B" ? <b className="text-emerald-700">clicked ✓</b> : "didn't click"}
              </div>
            ))}
          </div>
          {(["A", "B"] as const).map((arm) => {
            const c = arm === "A" ? A : B;
            return (
              <div key={arm} className="grid grid-cols-[7rem_1fr_15rem] items-center gap-3">
                <span>{arm === "A" ? "Before" : "After v1"}</span>
                <Bar value={c.exposures} of={rule.n_min_per_arm} tone={arm} />
                <span className="tabular-nums text-muted-foreground">
                  {num(c.exposures)} visitors · <b className="text-foreground">{num(c.conversions)}</b> clicked ({c.exposures ? pct(c.conversions / c.exposures) : "–"})
                </span>
              </div>
            );
          })}
          {result && (
            <div
              className={cn(
                "rounded-lg border p-3",
                result.verdict === "ship_b" ? "border-emerald-300 bg-emerald-50" : result.verdict === "keep_a" ? "border-red-300 bg-red-50" : "border-amber-300 bg-amber-50"
              )}
            >
              <div className="text-base font-semibold">Result: {verdictWords(result, rule).title}.</div>
              <p className="mt-1">
                After v1 {pct(result.B.rate)} vs Before {pct(result.A.rate)}. Chance After v1 is truly better: {pct(result.p_b_better, 0)}; the rule you approved needs{" "}
                {pct(rule.prob_threshold, 0)} to call a winner.
                {result.verdict !== "ship_b" && run.lift > 0 && (
                  <> A gain this small (+{pct(run.lift, 0)}) needs about {num(sampleSizePerArm(rule.baseline_rate, run.lift))} visitors per page to prove, not {num(rule.n_min_per_arm)}.</>
                )}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {run.name === "estimate"
                  ? "Every run rolls new random visitors, so the numbers change slightly each time, the way two real weeks of traffic would."
                  : "This example is fixed, so it shows the same outcome every time."}{" "}
                Saved below, labelled simulated.
              </p>
            </div>
          )}
        </div>
      )}

      {(synthetic.length > 0 || live) && (
        <div className="space-y-2">
          <div className="font-semibold">Results</div>
          <table className="w-full">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Run</th>
                <th className="py-1 pr-3 font-medium">Before</th>
                <th className="py-1 pr-3 font-medium">After v1</th>
                <th className="py-1 font-medium">Result</th>
              </tr>
            </thead>
            <tbody>
              {synthetic.map((r) => {
                const a = r.analysis as Analysis;
                return (
                  <tr key={r.scenario} className="border-t border-border align-top">
                    <td className="py-2 pr-3">
                      <span className="rounded border border-violet-400 px-1 text-[10px] font-semibold uppercase text-violet-600">simulated</span>{" "}
                      {NAMES[r.scenario as ScenarioName] ?? r.scenario}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {pct(a.A.rate)}
                      <div className="text-xs text-muted-foreground">
                        {num(a.A.conversions)} of {num(a.A.exposures)}
                      </div>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {pct(a.B.rate)}
                      <div className="text-xs text-muted-foreground">
                        {num(a.B.conversions)} of {num(a.B.exposures)}
                      </div>
                    </td>
                    <td className="py-2">
                      <b>{verdictWords(a, rule).title}</b>
                      {a.verdict !== "insufficient_data" && (
                        <div className="text-xs text-muted-foreground">
                          {pct(a.p_b_better, 0)} sure After v1 is better · difference {a.diff >= 0 ? "+" : ""}
                          {pct(a.diff)} (likely between {pct(a.ci95[0])} and {pct(a.ci95[1])})
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-border">
                <td className="py-2 pr-3">
                  <span className="rounded border border-emerald-500 px-1 text-[10px] font-semibold uppercase text-emerald-700">real</span> Real visitors
                </td>
                <td colSpan={3} className="py-2 text-muted-foreground">
                  {real && real.analysis.A.exposures + real.analysis.B.exposures > 0
                    ? `${num(real.analysis.A.exposures + real.analysis.B.exposures)} visitors so far: ${verdictWords(real.analysis, rule).title}.`
                    : "None yet. Only real visitors show how the page actually performs; the runs above test the test."}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <a href={`/api/experiments/${exp.id}/export`}>
          <Button variant="outline">
            <Download className="h-4 w-4" /> Download report
          </Button>
        </a>
        {exp.status === "rolled_out" ? (
          <span className="text-emerald-700">
            Approved: <b>{exp.rollout_arm === "B" ? "After v1" : "Before"}</b> is the winner on the test link. Your real website is changed separately.
          </span>
        ) : live && hasWin && !decided ? (
          <>
            <Button disabled={!!busy} onClick={approveWinner}>
              {busy === "winner" ? "Approving…" : "Approve After v1 as the winner"}
            </Button>
            <span className="text-xs text-muted-foreground">Your sign-off before the winner is used (the test link only). A simulated win is not proof.</span>
          </>
        ) : null}
      </div>
    </div>
  );
}
