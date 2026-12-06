"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Gateway } from "@/components/gateway";
import { analyze, sampleSizePerArm, type Analysis, type ArmCounts, type DecisionRule } from "@/lib/workflow/stats";
import { scenarioFor, type ScenarioName } from "@/lib/workflow/simulate";

// Step 7, the simulated test: the A/B test run on pretend visitors, through the
// same assignment, recording and decision rule as the real test link. As soon
// as After v1 is approved, three runs start on their own, one after another:
// "as good as we estimate" (clicks rolled by chance at the checklist estimate),
// and the two labelled examples the assignment asks for (a clear win, and a
// result too close to call, fixed so they always show that). Each run is saved
// as labelled synthetic data and played back in its own card. Then one
// download for the whole page, and the approval of the winner.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const ORDER: ScenarioName[] = ["estimate", "clear", "inconclusive"];
const PLAY_MS = 4000;
const STEPS = 40;
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const num = (x: number) => x.toLocaleString("en-US");
const times = (lift: number) => `${(Math.round((1 + lift) * 10) / 10).toString()}×`;

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

/** The verdict in words. */
export function verdictWords(a: Analysis, rule: DecisionRule): { title: string; tone: "win" | "lose" | "tie" | "none" } {
  switch (a.verdict) {
    case "ship_b":
      return { title: "After v1 wins", tone: "win" };
    case "keep_a":
      return { title: "Before wins", tone: "lose" };
    case "inconclusive":
      return { title: "Can't tell yet", tone: "tie" };
    default:
      return { title: `Not enough visitors yet (needs ${num(rule.n_min_per_arm)} per page)`, tone: "none" };
  }
}

function Bar({ value, of, tone }: { value: number; of: number; tone: "A" | "B" }) {
  return (
    <div className="h-2 w-full rounded-full bg-muted">
      <div className={cn("h-2 rounded-full transition-[width] duration-100", tone === "A" ? "bg-red-400" : "bg-emerald-500")} style={{ width: `${Math.min(100, (value / Math.max(1, of)) * 100)}%` }} />
    </div>
  );
}

type Play = { trace: string; shown: number };

function countsOf(trace: string): { A: ArmCounts; B: ArmCounts } {
  const c = { a: 0, A: 0, b: 0, B: 0 } as Record<string, number>;
  for (const x of trace) c[x]++;
  return { A: { exposures: c.a + c.A, conversions: c.A }, B: { exposures: c.b + c.B, conversions: c.B } };
}

export function SimulatedTest({ exp, rev, rows, live }: { exp: Any; rev: Any; rows: Any[]; live: boolean }) {
  const router = useRouter();
  const rule = exp.decision_rule as DecisionRule;
  const estimate: number | null = rev?.projection?.relative_lift?.mid ?? null;
  const [plays, setPlays] = useState<Partial<Record<ScenarioName, Play>>>({});
  const [running, setRunning] = useState<ScenarioName | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(false);

  const lifts: Record<ScenarioName, number | null> = {
    estimate,
    clear: scenarioFor("clear", rule).lift,
    inconclusive: scenarioFor("inconclusive", rule).lift,
  };
  const saved = (name: ScenarioName) => rows.find((r) => r.source === "synthetic" && r.scenario === name);

  /** Runs one scenario on the server (saved, labelled simulated) and plays it back visitor by visitor. */
  const play = useCallback(
    async (name: ScenarioName) => {
      setRunning(name);
      const r = await post(`/api/experiments/${exp.id}/simulate`, { scenario: name });
      const trace: string = r.trace;
      await new Promise<void>((done) => {
        let k = 0;
        const t = setInterval(() => {
          k++;
          setPlays((p) => ({ ...p, [name]: { trace, shown: Math.round((trace.length * k) / STEPS) } }));
          if (k >= STEPS) {
            clearInterval(t);
            done();
          }
        }, PLAY_MS / STEPS);
      });
      setRunning(null);
    },
    [exp.id]
  );

  // As soon as After v1 is approved: run whatever hasn't run yet, one after another.
  useEffect(() => {
    if (!live || started.current) return;
    const todo = ORDER.filter((n) => !saved(n) && (n !== "estimate" || estimate != null));
    if (!todo.length) return;
    started.current = true;
    (async () => {
      try {
        for (const n of todo) await play(n);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setRunning(null);
        router.refresh();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  async function again(name: ScenarioName) {
    setErr(null);
    try {
      await play(name);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setRunning(null);
      router.refresh();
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

  const real = rows.find((r) => r.source === "real");
  const hasWin = rows.some((r) => r.analysis.verdict === "ship_b");
  const decided = ["rolled_out", "rollout_rejected"].includes(exp.status);

  const card = (name: ScenarioName) => {
    const l = lifts[name];
    const b = l == null ? null : rule.baseline_rate * (1 + l);
    const p = plays[name];
    const s = saved(name);
    // While playing: counts so far; after: the run's own result (fresh) or the saved one.
    const c = p ? countsOf(p.trace.slice(0, p.shown)) : s ? { A: s.analysis.A, B: s.analysis.B } : null;
    const playing = !!p && p.shown < p.trace.length;
    const result: Analysis | null = p && !playing ? analyze(c!.A, c!.B, rule) : !p && s ? (s.analysis as Analysis) : null;
    const v = result ? verdictWords(result, rule) : null;
    const question = name === "estimate" ? "If After v1 is as good as we estimate" : name === "clear" ? "If After v1 were clearly better" : "If After v1 were only a little better";
    const setup =
      b == null || l == null
        ? "Needs the estimate from step 6"
        : name === "estimate"
          ? `After v1 at ${pct(b)} vs Before ${pct(rule.baseline_rate)} (${l >= 0 ? "+" : ""}${pct(l, 0)}, our estimate)`
          : `Example: After v1 at ${pct(b)} vs Before ${pct(rule.baseline_rate)} (${times(l)} the clicks)`;
    const meaning = !result
      ? null
      : name === "estimate"
        ? result.verdict === "ship_b"
          ? "So a test this size would likely catch the gain we expect."
          : l && l > 0
            ? `So a ${num(rule.n_min_per_arm * 2)}-visitor test likely can't prove our estimate: it would need about ${num(sampleSizePerArm(rule.baseline_rate, l))} visitors per page.`
            : "So we don't expect After v1 to move clicks much."
        : name === "clear"
          ? "This is what a clear win looks like."
          : "This is what a result too close to call looks like.";
    return (
      <div
        key={name}
        className={cn(
          "flex flex-col gap-2 rounded-xl border bg-gradient-to-b from-white to-[#fafcff] p-4 shadow-[0_1px_2px_rgba(16,24,40,.04),0_8px_24px_-14px_rgba(66,80,213,.18)]",
          running === name ? "border-[#556adc]/60 ring-2 ring-[#556adc]/25" : "border-border",
          !live && "opacity-60"
        )}
      >
        <div className="font-semibold leading-snug">{question}</div>
        <div className="text-xs text-muted-foreground">{setup}</div>
        <div className="space-y-1.5 pt-1">
          {(["A", "B"] as const).map((arm) => {
            const x = c ? c[arm] : { exposures: 0, conversions: 0 };
            return (
              <div key={arm} className="space-y-0.5">
                <div className="flex justify-between text-xs">
                  <span>{arm === "A" ? "Before" : "After v1"}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {num(x.conversions)} of {num(x.exposures)} clicked{x.exposures ? ` (${pct(x.conversions / x.exposures)})` : ""}
                  </span>
                </div>
                <Bar value={x.exposures} of={rule.n_min_per_arm} tone={arm} />
              </div>
            );
          })}
        </div>
        <div className="mt-1 min-h-[3.5rem]">
          {playing ? (
            <div className="flex items-center gap-2 text-sm text-[#496d21]">
              <Gateway size={18} tone="green" pulse /> Running… {num(c!.A.exposures + c!.B.exposures)} visitors so far
            </div>
          ) : v && result ? (
            <>
              <div className={cn("text-base font-semibold", v.tone === "win" ? "text-emerald-700" : v.tone === "lose" ? "text-red-700" : "text-amber-700")}>{v.title}</div>
              <div className="text-xs text-muted-foreground">
                {pct(result.p_b_better, 0)} sure After v1 is better (the rule needs {pct(rule.prob_threshold, 0)}). {meaning}
              </div>
            </>
          ) : (
            <div className="text-sm text-muted-foreground">{live ? (running ? "Waiting its turn…" : "Not run yet") : "Runs on its own once you approve After v1."}</div>
          )}
        </div>
        {live && !running && result && (
          <button type="button" onClick={() => again(name)} className="inline-flex items-center gap-1 self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
            <RotateCcw className="h-3 w-3" /> Run again
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground">
        As soon as you approve After v1, the A/B test runs on {num(rule.n_min_per_arm * 2)} pretend visitors, three ways: half see Before, half see After v1, clicks are
        counted, and the rule you approved names the winner. Same rules as the real test; made-up visitors.
      </p>
      <div className="grid gap-3 md:grid-cols-3">{ORDER.map(card)}</div>
      {err && <p className="text-destructive">{err}</p>}
      <p className="text-xs text-muted-foreground">
        <span className="rounded border border-emerald-500 px-1 text-[10px] font-semibold uppercase text-emerald-700">real</span> Real visitors:{" "}
        {real && real.analysis.A.exposures + real.analysis.B.exposures > 0
          ? `${num(real.analysis.A.exposures + real.analysis.B.exposures)} so far, ${verdictWords(real.analysis, rule).title.toLowerCase()}.`
          : "none yet. Only real visitors show how the page actually performs; the runs above test the test."}
      </p>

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
        ) : live && hasWin && !decided && !running ? (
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
