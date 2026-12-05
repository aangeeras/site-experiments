"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** Elapsed ms since `since`, re-rendering a few times a second. */
function useElapsed(since: number | null) {
  // null until the first client tick, so the server render and the first
  // client render agree (no hydration mismatch); then it updates 4×/second.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (since == null) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [since]);
  return since == null || now == null ? 0 : Math.max(0, now - since);
}

/** Fills toward (but never reaches) the end of the current stage as time
 *  passes, so the bar keeps moving without claiming a step is done before
 *  the server says so. 63% of the stage after `expectedMs`, ~95% after 3×. */
function easedFraction(elapsedMs: number, expectedMs: number) {
  return 1 - Math.exp(-elapsedMs / expectedMs);
}

function fmt(ms: number) {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export type Stage = { key: string; label: string; expectedMs: number };

/**
 * A determinate, multi-stage progress bar. `current` is the index of the
 * running stage (stages before it are complete); the running stage fills
 * gradually with time. `done` fills the bar completely.
 */
export function StagedProgress({
  stages,
  current,
  stageStartedAt,
  startedAt,
  done = false,
  detail,
  className,
}: {
  stages: Stage[];
  current: number;
  stageStartedAt: number | null;
  startedAt?: number | null;
  done?: boolean;
  detail?: React.ReactNode;
  className?: string;
}) {
  const stageElapsed = useElapsed(done ? null : stageStartedAt);
  const totalElapsed = useElapsed(done ? null : startedAt ?? stageStartedAt);
  const weights = stages.map((s) => s.expectedMs);
  const total = weights.reduce((a, b) => a + b, 0);
  const before = weights.slice(0, current).reduce((a, b) => a + b, 0);
  const within = current < stages.length ? weights[current] * Math.min(0.95, easedFraction(stageElapsed, weights[current])) : 0;
  const raw = done ? 100 : Math.min(99, ((before + within) / total) * 100);
  // Never move backwards (e.g. when a rewrite adds stages and the total
  // grows). Adjusting state during render is React's documented pattern
  // for deriving state from changing props.
  const [maxPct, setMaxPct] = useState(raw);
  if (raw > maxPct) setMaxPct(raw);
  const pct = Math.max(raw, maxPct);
  const running = stages[Math.min(current, stages.length - 1)];

  return (
    <div className={cn("space-y-2", className)} role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="inline-flex items-center gap-2 font-medium">
          {done ? <Check className="h-4 w-4 text-emerald-500" /> : <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          {done ? "Done" : running.label}
        </span>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {Math.round(pct)}%{!done && totalElapsed > 0 ? ` · ${fmt(totalElapsed)}` : ""}
        </span>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-label={done ? "Done" : running.label}
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
      </div>
      <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {stages.map((s, i) => (
          <li
            key={s.key}
            className={cn(
              "inline-flex items-center gap-1",
              done || i < current ? "text-foreground/80" : i === current ? "text-primary font-medium" : "text-muted-foreground"
            )}
          >
            {done || i < current ? <Check className="h-3 w-3" /> : <span className="inline-block h-1.5 w-1.5 rounded-full bg-current" />}
            {s.label}
          </li>
        ))}
      </ol>
      {detail && <div className="text-xs text-muted-foreground">{detail}</div>}
    </div>
  );
}
