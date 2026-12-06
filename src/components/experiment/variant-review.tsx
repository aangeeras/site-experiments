"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ExternalLink, Monitor, Smartphone, X } from "lucide-react";
import { cn } from "@/lib/utils";

// Step 4's review of the A/B variant, laid out as a before/after: a summary
// (✗ what's wrong with the current page, ✓ what the new version does), the two
// versions side by side (or one at a time) with every change highlighted, and
// each change listed under the page section it sits in.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Block = { id: string; kind: string; text: string; level?: number };
type Mode = "side" | "A" | "B";

const DESKTOP = 1280;
const MOBILE = 390;
const PANEL_H = 900;

/** The page section a block sits in: the nearest heading above it. */
function sectionOf(blocks: Block[], id: string): string {
  const i = blocks.findIndex((b) => b.id === id);
  for (let j = i; j >= 0; j--) if (blocks[j].kind === "heading") return blocks[j].text;
  return "Top of the page";
}

/** One version of the page, rendered at a real device width and scaled to fit its panel. */
function Panel({ src, arm, device, title }: { src: string; arm: "A" | "B"; device: "desktop" | "mobile"; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const pageW = device === "desktop" ? DESKTOP : MOBILE;
  const scale = w ? Math.min(1, w / pageW) : 1;
  return (
    <div className="min-w-0 flex-1 overflow-hidden rounded-lg border-2 border-foreground/80">
      <div className={cn("flex items-center justify-between gap-2 border-b-2 border-foreground/80 px-3 py-2", arm === "A" ? "bg-red-200/70" : "bg-sky-200/70")}>
        <span className="text-base font-semibold">{arm === "A" ? "Before" : "After"}</span>
        <span className="text-xs">{title}</span>
        <a className="inline-flex items-center gap-1 text-xs underline underline-offset-4" href={src} target="_blank" rel="noreferrer">
          Full size <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <div ref={box} className="overflow-hidden bg-white" style={{ height: PANEL_H }}>
        <iframe
          title={`${arm === "A" ? "Before" : "After"}: ${title}`}
          src={src}
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          className={cn("border-0 bg-white", device === "mobile" && "mx-auto block")}
          style={{
            width: pageW,
            height: PANEL_H / scale,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: "top left",
          }}
        />
      </div>
    </div>
  );
}

export function VariantReview({ exp, rev, blocks }: { exp: Any; rev: Any; blocks: Block[] }) {
  const changes: Any[] = useMemo(() => rev.changes ?? [], [rev.changes]);
  const blockText = useMemo(() => new Map(blocks.map((b) => [b.id, b.text])), [blocks]);
  const groups = useMemo(() => {
    const out: Array<{ section: string; items: Array<{ c: Any; n: number }> }> = [];
    changes.forEach((c, i) => {
      const section = sectionOf(blocks, c.block_id);
      const g = out.find((x) => x.section === section) ?? (out.push({ section, items: [] }), out[out.length - 1]);
      g.items.push({ c, n: i + 1 });
    });
    return out;
  }, [changes, blocks]);
  // Main sections: h1/h2 headings (sub-headings sit inside them).
  const sections = blocks.filter((b) => b.kind === "heading" && (b.level ?? 2) <= 2).length || 1;

  // ✗: the problem B targets and the checks it should fix; ✓: what each change does.
  const fix = exp.assessment?.chosen_fix;
  const weakChecks: Any[] = (exp.assessment?.checks ?? []).filter((c: Any) => fix?.checks?.includes(c.id) && c.score !== null && c.score < 2);
  const before: string[] = [...(fix?.problem ? [fix.problem] : []), ...weakChecks.map((c) => `${c.item} (scored ${c.score}/2)`)];
  const after: string[] = changes.map((c, i) => c.rationale || `Change ${i + 1}`);

  const [mode, setMode] = useState<Mode>("side");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [anchor, setAnchor] = useState<number | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const hl = changes.map((c) => c.block_id).join(",");
  const src = (arm: "A" | "B") => `/api/experiments/${exp.id}/preview?arm=${arm}&rev=${rev.id}&hl=${hl}${anchor ? `#xp-chg-${anchor}` : ""}`;

  function show(n: number) {
    setAnchor(n);
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="space-y-5">
      <p className="text-sm">
        <b>Before (A)</b> is your current page, unchanged. <b>After (B)</b> is the new version, with its {changes.length} change{changes.length === 1 ? "" : "s"} highlighted in
        green. Once you approve, visitors see A or B at random, and the test compares how many of each click the primary CTA.{" "}
        <span className="text-muted-foreground">
          B changes {groups.length} of the page&apos;s {sections} sections on purpose: it tests one idea (the hypothesis in step 3), so a lift can be credited to that idea. The
          rework of every section is the Rebuilt page in step 3.
        </span>
      </p>

      <div ref={top} className="flex scroll-mt-4 flex-wrap items-center justify-center gap-3">
        {(
          [
            ["side", "Side-by-side"],
            ["A", "Before"],
            ["B", "After"],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cn(
              "rounded-lg border-2 border-foreground/80 px-5 py-2 text-sm font-semibold shadow-[3px_3px_0_0] shadow-foreground/80 active:translate-x-px active:translate-y-px",
              mode === m ? "bg-lime-300" : "bg-background hover:bg-muted"
            )}
          >
            {label}
          </button>
        ))}
        <div className="ml-2 inline-flex rounded-md border border-border p-0.5">
          <button type="button" onClick={() => setDevice("desktop")} className={cn("rounded px-2 py-1", device === "desktop" && "bg-muted")} aria-label="Desktop view">
            <Monitor className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setDevice("mobile")} className={cn("rounded px-2 py-1", device === "mobile" && "bg-muted")} aria-label="Mobile view">
            <Smartphone className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className={cn("grid gap-x-8 gap-y-2 text-sm", mode === "side" && "sm:grid-cols-2")}>
        {mode !== "B" && (
          <ul className="space-y-2">
            {before.map((t, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                  <X className="h-3 w-3" />
                </span>
                {t}
              </li>
            ))}
          </ul>
        )}
        {mode !== "A" && (
          <ul className="space-y-2">
            {after.map((t, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <Check className="h-3 w-3" />
                </span>
                <span>
                  {t}{" "}
                  <button type="button" className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => show(i + 1)}>
                    show
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex gap-4">
        {mode !== "B" && <Panel key={`A-${device}-${anchor ?? 0}`} src={src("A")} arm="A" device={device} title="current page" />}
        {mode !== "A" && <Panel key={`B-${device}-${anchor ?? 0}`} src={src("B")} arm="B" device={device} title="new version" />}
      </div>

      <div className="space-y-3">
        <h3 className="text-lg">Every change, by section</h3>
        {groups.map((g) => (
          <div key={g.section} className="rounded-lg border border-border">
            <div className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
              Section: <span className="font-medium text-foreground">{g.section}</span>
            </div>
            <ul className="divide-y divide-border">
              {g.items.map(({ c, n }) => (
                <li key={n} className="space-y-2 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700">Change {n}</span>
                    <span>{c.op === "cta" ? "Button label" : c.op === "move_before" ? "Moved section" : "Text rewrite"}</span>
                    <span className="font-mono">[{c.block_id}]</span>
                    <button type="button" className="ml-auto underline underline-offset-4 hover:text-foreground" onClick={() => show(n)}>
                      Show on the page
                    </button>
                  </div>
                  {c.op === "move_before" ? (
                    <p>
                      “{(c.before || blockText.get(c.block_id) || "").slice(0, 120)}” <ArrowRight className="inline h-3.5 w-3.5" /> now sits before “
                      {(blockText.get(c.target_block_id) ?? "").slice(0, 120)}”
                    </p>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="rounded-md border border-red-300 bg-red-50/60 p-2">
                        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-red-700">Before · A</div>
                        <div className="text-muted-foreground">{c.before}</div>
                      </div>
                      <div className="rounded-md border border-emerald-400 bg-emerald-50/60 p-2">
                        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-emerald-700">After · B</div>
                        <div>{c.after}</div>
                      </div>
                    </div>
                  )}
                  {c.rationale && <p className="text-xs text-muted-foreground">Why: {c.rationale}</p>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
