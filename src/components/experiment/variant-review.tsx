"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ExternalLink, Monitor, Smartphone } from "lucide-react";
import { cn } from "@/lib/utils";

// Step 4's review of the A/B variant: what A and B are, every change listed
// under the page section it sits in (before → after), and a large preview of
// either version with the changed blocks outlined.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Block = { id: string; kind: string; text: string; level?: number };

const DESKTOP = 1280;
const MOBILE = 390;

/** The page section a block sits in: the nearest heading above it. */
function sectionOf(blocks: Block[], id: string): string {
  const i = blocks.findIndex((b) => b.id === id);
  for (let j = i; j >= 0; j--) if (blocks[j].kind === "heading") return blocks[j].text;
  return "Top of the page";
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

  const [arm, setArm] = useState<"A" | "B">("B");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [anchor, setAnchor] = useState<number | null>(null);
  const hl = changes.map((c) => c.block_id).join(",");
  const src = `/api/experiments/${exp.id}/preview?arm=${arm}&rev=${rev.id}&hl=${hl}${anchor ? `#xp-chg-${anchor}` : ""}`;

  // Render the page at a real desktop width and scale it to fit the panel.
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setBoxW(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const pageW = device === "desktop" ? DESKTOP : MOBILE;
  const scale = device === "desktop" && boxW ? Math.min(1, boxW / DESKTOP) : 1;
  const viewH = 720;

  function show(n: number, which: "A" | "B") {
    setArm(which);
    setAnchor(n);
    box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
        <p>
          <b>A is your current page, unchanged</b> (the control). <b>B is the new version</b>, with the {changes.length} change{changes.length === 1 ? "" : "s"} below. Once
          you approve, visitors see A or B at random and the test compares how many of each click the primary CTA.
        </p>
        <p className="mt-1 text-muted-foreground">
          B changes {groups.length} of the page&apos;s {sections} sections on purpose: it tests one idea (the hypothesis in step 3), so a lift can be credited to that idea. The full
          rework of every section is the <b>Rebuilt page</b> in step 3.
        </p>
      </div>

      <div className="space-y-3">
        {groups.map((g) => (
          <div key={g.section} className="rounded-lg border border-border">
            <div className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
              Section: <span className="font-medium text-foreground">{g.section}</span>
            </div>
            <ul className="divide-y divide-border">
              {g.items.map(({ c, n }) => (
                <li key={n} className="space-y-2 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-700">Change {n}</span>
                    <span>{c.op === "cta" ? "Button label" : c.op === "move_before" ? "Moved section" : "Text rewrite"}</span>
                    <span className="font-mono">[{c.block_id}]</span>
                    <span className="ml-auto flex gap-3">
                      <button type="button" className="underline underline-offset-4 hover:text-foreground" onClick={() => show(n, "A")}>
                        Show in A
                      </button>
                      <button type="button" className="underline underline-offset-4 hover:text-foreground" onClick={() => show(n, "B")}>
                        Show in B
                      </button>
                    </span>
                  </div>
                  {c.op === "move_before" ? (
                    <p>
                      “{(c.before || blockText.get(c.block_id) || "").slice(0, 120)}” <ArrowRight className="inline h-3.5 w-3.5" /> now sits before “
                      {(blockText.get(c.target_block_id) ?? "").slice(0, 120)}”
                    </p>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="rounded-md border border-border p-2">
                        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Before · A</div>
                        <div className="text-muted-foreground">{c.before}</div>
                      </div>
                      <div className="rounded-md border border-amber-500/50 bg-amber-500/5 p-2">
                        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-amber-700">After · B</div>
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

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-border p-0.5 text-sm">
            {(["A", "B"] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => setArm(a)}
                className={cn("rounded px-3 py-1", arm === a ? "bg-foreground text-background" : "hover:bg-muted")}
              >
                {a === "A" ? "A · current page" : "B · new version"}
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-md border border-border p-0.5 text-sm">
            <button type="button" onClick={() => setDevice("desktop")} className={cn("rounded px-2 py-1", device === "desktop" ? "bg-muted" : "")} aria-label="Desktop">
              <Monitor className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => setDevice("mobile")} className={cn("rounded px-2 py-1", device === "mobile" ? "bg-muted" : "")} aria-label="Mobile">
              <Smartphone className="h-4 w-4" />
            </button>
          </div>
          <span className="text-xs text-muted-foreground">Changed parts are outlined in orange.</span>
          <a className="ml-auto inline-flex items-center gap-1 text-sm text-primary hover:underline" href={src} target="_blank" rel="noreferrer">
            Open full size <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
        <div ref={box} className="scroll-mt-4 overflow-hidden rounded-lg border border-border bg-white" style={{ height: viewH }}>
          <iframe
            key={`${arm}-${device}-${anchor ?? 0}`}
            title={`Preview: ${arm === "A" ? "current page" : "new version"}`}
            src={src}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            className={cn("border-0 bg-white", device === "mobile" && "mx-auto block")}
            style={{
              width: pageW,
              height: viewH / scale,
              transform: scale < 1 ? `scale(${scale})` : undefined,
              transformOrigin: "top left",
            }}
          />
        </div>
      </div>
    </div>
  );
}
