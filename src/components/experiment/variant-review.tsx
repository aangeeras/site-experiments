"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ExternalLink, Monitor, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Step 4's review, laid out as a before/after: a summary (✗ what's wrong with
// the current page, ✓ what the new version does), the versions side by side
// (or one at a time) with every change highlighted, each change listed under
// the page section it sits in, and Confirm / Remove for claims that are
// subject to approval. Version C (one industry) is a proposal, shown beside A.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Block = { id: string; kind: string; text: string; level?: number };
type Mode = "side" | "A" | "B" | "C";
type Arm = "A" | "B" | "C";

const DESKTOP = 1280;
const MOBILE = 390;
const PANEL_H = 900;
const SUMMARY_MAX = 6;

/** The page section a block sits in: the nearest heading above it. */
function sectionOf(blocks: Block[], id: string): string {
  const i = blocks.findIndex((b) => b.id === id);
  for (let j = i; j >= 0; j--) if (blocks[j].kind === "heading") return blocks[j].text;
  return "Top of the page";
}

/**
 * One version of the page in a tall window: rendered at a real device width,
 * scaled to fit, and scrollable inside. A track on the right shows how far
 * down you are; until the reader scrolls, a hint says there's a whole page.
 * The preview reports its scroll position (postMessage), so two windows can
 * scroll together.
 */
export function PagePanel({
  src,
  name,
  title,
  tone,
  device,
  height = PANEL_H,
  header,
  frameRef,
  onRatio,
}: {
  src: string;
  name: string;
  title: React.ReactNode;
  tone: "before" | "v1" | "v2";
  device: "desktop" | "mobile";
  height?: number;
  header?: React.ReactNode;
  frameRef?: (el: HTMLIFrameElement | null) => void;
  onRatio?: (r: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [w, setW] = useState(0);
  const [ratio, setRatio] = useState(0);
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.data?.xp !== "scroll") return;
      const r = Math.max(0, Math.min(1, Number(e.data.r) || 0));
      setRatio(r);
      if (r > 0.01) setMoved(true);
      onRatio?.(r);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [onRatio]);
  const pageW = device === "desktop" ? DESKTOP : MOBILE;
  const inner = Math.max(0, w - 14);
  const scale = inner ? Math.min(1, inner / pageW) : 1;
  return (
    <div className="min-w-0 flex-1 overflow-hidden rounded-xl border-2 border-foreground/80">
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 border-b-2 border-foreground/80 px-3 py-2",
          tone === "before" ? "bg-red-100" : tone === "v1" ? "bg-emerald-100" : "bg-amber-100"
        )}
      >
        {header ?? <span className="text-base font-semibold">{name}</span>}
        <span className="text-xs">{title}</span>
        <a className="inline-flex items-center gap-1 text-xs underline underline-offset-4" href={src} target="_blank" rel="noreferrer">
          Open full size <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <div ref={box} className="relative overflow-hidden bg-white" style={{ height }}>
        <iframe
          ref={(el) => {
            frame.current = el;
            frameRef?.(el);
          }}
          title={`${name}: whole page`}
          src={src}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          className={cn("border-0 bg-white", device === "mobile" && "mx-auto block")}
          style={{ width: pageW, height: height / scale, transform: scale < 1 ? `scale(${scale})` : undefined, transformOrigin: "top left" }}
        />
        {/* How far down the page you are. */}
        <div className="pointer-events-none absolute inset-y-0 right-0 w-3.5 border-l border-border bg-muted/80">
          <div className="absolute left-0.5 right-0.5 h-[12%] rounded-full bg-foreground/50" style={{ top: `${ratio * 88}%` }} />
        </div>
        {!moved && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-b from-white/0 via-white/90 to-white pb-3 pt-10 text-center text-sm font-semibold">
            ↓ Scroll inside for the whole page
          </div>
        )}
      </div>
    </div>
  );
}

/** Legacy step 4 (one-idea variants): one version of the page. */
function Panel({ src, arm, device, title }: { src: string; arm: Arm; device: "desktop" | "mobile"; title: string }) {
  const name = arm === "A" ? "Before" : arm === "B" ? "After" : "Version C";
  return <PagePanel src={src} name={name} title={title} tone={arm === "A" ? "before" : arm === "B" ? "v1" : "v2"} device={device} />;
}

export function opLabel(c: Any): string {
  if (c.op === "add_cta") return `Added button → ${c.destination === "sales" ? "talk to sales" : "the platform"}`;
  if (c.op === "visual_note") return "Sample image (reviewers only; visitors never see it)";
  if (c.op === "remove_section") return "Section removed";
  if (c.op === "add_section") return "New section";
  return c.op === "cta" ? "Button label" : c.op === "move_before" ? "Moved section" : "Text rewrite";
}

export function VariantReview({
  exp,
  rev,
  blocks,
  editable = false,
  busy = null,
  onClaim,
}: {
  exp: Any;
  rev: Any;
  blocks: Block[];
  /** Waiting for approval: pending claims can be confirmed or removed. */
  editable?: boolean;
  busy?: string | null;
  onClaim?: (index: number, use: "pending" | "safe") => void;
}) {
  const changes: Any[] = useMemo(() => rev.changes ?? [], [rev.changes]);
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
  const rework = !!exp.teardown_request?.industry && changes.length > 0 && exp.assessment?.rebuild?.status === "ok";
  const versionC = exp.assessment?.rebuild_industry?.status === "ok" ? exp.assessment.rebuild_industry : null;
  const pending = changes.map((c, i) => ({ c, i })).filter(({ c }) => c.pending_after);
  const dropped: Any[] = rev.projection?.dropped_edits ?? [];
  const gaps: string[] = rev.projection?.coverage_gaps ?? [];

  // ✗: what's wrong with the current page; ✓: what each change does.
  const fix = exp.assessment?.chosen_fix;
  const weakChecks: Any[] = (exp.assessment?.checks ?? []).filter((c: Any) =>
    rework ? c.score !== null && c.score === 0 : fix?.checks?.includes(c.id) && c.score !== null && c.score < 2
  );
  const before: string[] = rework
    ? [...(exp.assessment?.synthesis?.top_fixes ?? []).slice(0, 3).map((f: Any) => f.problem), ...weakChecks.slice(0, 3).map((c) => `${c.item} (scored 0/2)`)]
    : [...(fix?.problem ? [fix.problem] : []), ...weakChecks.map((c) => `${c.item} (scored ${c.score}/2)`)];
  const after: string[] = changes.map((c, i) => c.rationale || `Change ${i + 1}`);

  const [mode, setMode] = useState<Mode>("side");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [anchor, setAnchor] = useState<number | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const hl = changes.map((c) => (c.added_id ? c.added_id : c.block_id)).join(",");
  const src = (arm: Arm) =>
    arm === "C" ? `/api/experiments/${exp.id}/preview?arm=C` : `/api/experiments/${exp.id}/preview?arm=${arm}&rev=${rev.id}&hl=${hl}${anchor ? `#xp-chg-${anchor}` : ""}`;

  function show(n: number) {
    setAnchor(n);
    if (mode === "C") setMode("side");
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const modes: Array<[Mode, string]> = [
    ["side", "Side-by-side"],
    ["A", "Before"],
    ["B", "After"],
    ...(versionC ? ([["C", `Version C · ${versionC.industry?.name ?? "one industry"}`]] as Array<[Mode, string]>) : []),
  ];

  return (
    <div className="space-y-5">
      <p className="text-sm">
        <b>Before (A)</b> is your current page, unchanged. <b>After (B)</b> is the new version, with its {changes.length} change{changes.length === 1 ? "" : "s"} highlighted in
        green. Once you approve, visitors see A or B at random, and the test compares how many of each take a next step.{" "}
        <span className="text-muted-foreground">
          {rework ? (
            <>
              B carries the rebuilt page (version B, for every industry) into the live page: it changes {groups.length} of the page&apos;s {sections} sections and is tested as
              a whole, with one hypothesis.
            </>
          ) : (
            <>
              B changes {groups.length} of the page&apos;s {sections} sections on purpose: it tests one idea (the hypothesis in step 3), so a lift can be credited to that idea.
            </>
          )}
          {versionC && <> Version C, the page for one industry, is a proposal: compare it here, but it is not in the test.</>}
        </span>
      </p>

      {pending.length > 0 && (
        <div className="space-y-2 rounded-lg border-2 border-amber-500/60 bg-amber-500/5 p-3 text-sm">
          <div className="font-medium">Subject to approval: {pending.length} claim{pending.length === 1 ? "" : "s"} your current page doesn&apos;t back yet</div>
          <p className="text-xs text-muted-foreground">
            B goes live with the safe wording. Confirm a claim only if your team can stand behind it; confirmed wording goes live in B, and approval covers exactly what you confirmed.
          </p>
          <ul className="space-y-2">
            {pending.map(({ c, i }) => (
              <li key={i} className="rounded-md border border-border bg-background p-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-medium text-amber-700">Change {i + 1}</span>
                  <b>{c.pending_claim || "claim to confirm"}</b>
                  <span className={cn("ml-auto font-medium", c.use_pending ? "text-emerald-700" : "text-muted-foreground")}>
                    {c.use_pending ? "Confirmed: live in B" : "Not confirmed: safe wording live"}
                  </span>
                </div>
                <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                  <div className={cn("rounded border p-2", !c.use_pending ? "border-emerald-400" : "border-border opacity-60")}>
                    <div className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">Safe wording</div>
                    {c.after}
                  </div>
                  <div className={cn("rounded border p-2", c.use_pending ? "border-emerald-400" : "border-border opacity-60")}>
                    <div className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">With the claim</div>
                    {c.pending_after}
                  </div>
                </div>
                {editable && onClaim && (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant={c.use_pending ? "outline" : "default"} disabled={!!busy || c.use_pending} onClick={() => onClaim(i, "pending")}>
                      Confirm claim
                    </Button>
                    <Button size="sm" variant="outline" disabled={!!busy || !c.use_pending} onClick={() => onClaim(i, "safe")}>
                      Remove claim
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div ref={top} className="flex scroll-mt-4 flex-wrap items-center justify-center gap-3">
        {modes.map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={cn(
              "rounded-lg border-2 border-foreground/80 px-5 py-2 text-sm font-semibold shadow-[3px_3px_0_0] shadow-foreground/80 active:translate-x-px active:translate-y-px",
              mode === m ? (m === "C" ? "bg-violet-300" : "bg-lime-300") : "bg-background hover:bg-muted"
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

      {mode !== "C" ? (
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
              {after.slice(0, SUMMARY_MAX).map((t, i) => (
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
              {after.length > SUMMARY_MAX && <li className="pl-7 text-xs text-muted-foreground">…and {after.length - SUMMARY_MAX} more, listed below by section.</li>}
            </ul>
          )}
        </div>
      ) : (
        <p className="text-center text-sm text-muted-foreground">
          {versionC?.summary?.split("\n")[0]}{" "}
          <span className="text-amber-700">
            {versionC?.page && "changes" in versionC.page
              ? `Proposal, not in the test: version C carried into your page (${versionC.page.changes.length} changes, highlighted).`
              : versionC?.page && "error" in versionC.page
                ? `Proposal, not in the test. Its page couldn't be built (${versionC.page.error}), so this is its copy only.`
                : "Proposal, not in the test: copy only."}
          </span>
        </p>
      )}

      <div className="flex gap-4">
        {mode !== "B" && <Panel key={`A-${device}-${anchor ?? 0}`} src={src("A")} arm="A" device={device} title="current page" />}
        {(mode === "side" || mode === "B") && <Panel key={`B-${device}-${anchor ?? 0}`} src={src("B")} arm="B" device={device} title="new version (tested)" />}
        {mode === "C" && <Panel key={`C-${device}`} src={src("C")} arm="C" device={device} title={`${versionC?.industry?.name ?? "one industry"} (proposal)`} />}
      </div>

      <div className="space-y-3">
        <h3 className="text-lg">Every change, by section</h3>
        <ChangeList changes={changes} blocks={blocks} onShow={show} />
        <PlanNotes gaps={gaps} dropped={dropped} />
      </div>
    </div>
  );
}

/** Every change, grouped under the page section it sits in. */
export function ChangeList({
  changes,
  blocks,
  onShow,
  beforeLabel = "Before · A",
  afterLabel = "After · B",
}: {
  changes: Any[];
  blocks: Block[];
  onShow: (n: number) => void;
  beforeLabel?: string;
  afterLabel?: string;
}) {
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
  return (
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
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700">Change {n}</span>
                  <span>{opLabel(c)}</span>
                  <span className="font-mono">[{c.added_id ?? c.block_id}]</span>
                  {c.pending_after && (
                    <span className="rounded border border-amber-500/60 px-1.5 text-[10px] uppercase text-amber-700">{c.use_pending ? "claim confirmed" : "subject to approval"}</span>
                  )}
                  <button type="button" className="ml-auto underline underline-offset-4 hover:text-foreground" onClick={() => onShow(n)}>
                    Show on the page
                  </button>
                </div>
                {c.op === "move_before" ? (
                  <p>
                    “{(c.before || blockText.get(c.block_id) || "").slice(0, 120)}” <ArrowRight className="inline h-3.5 w-3.5" /> now sits before “
                    {(blockText.get(c.target_block_id) ?? "").slice(0, 120)}”
                  </p>
                ) : c.op === "remove_section" ? (
                  <div className="rounded-md border border-red-300 bg-red-50/60 p-2">
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-red-700">Removed in {afterLabel}</div>
                    <div className="text-muted-foreground line-through">{(c.before || blockText.get(c.block_id) || "").slice(0, 160)}</div>
                  </div>
                ) : c.op === "add_section" ? (
                  <div className="rounded-md border border-emerald-400 bg-emerald-50/60 p-2">
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-emerald-700">
                      New section · {afterLabel}, after “{(blockText.get(c.block_id) ?? "").slice(0, 60)}”, in the layout of “{(blockText.get(c.target_block_id) ?? "").slice(0, 60)}”
                    </div>
                    <div className="font-medium">{c.after}</div>
                    {c.body && <div className="mt-1">{c.body}</div>}
                    {c.bullets?.length > 0 && (
                      <ul className="mt-1 list-disc pl-5">
                        {c.bullets.map((x: string, j: number) => (
                          <li key={j}>{x}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : c.op === "visual_note" ? (
                  <div className="rounded-md border-2 border-dashed border-slate-300 bg-slate-50 p-2 text-slate-600">Sample image: {c.after}</div>
                ) : c.op === "add_cta" ? (
                  <div className="rounded-md border border-emerald-400 bg-emerald-50/60 p-2">
                    <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-emerald-700">New button · {afterLabel}, after “{(blockText.get(c.block_id) ?? "").slice(0, 60)}”</div>
                    <div>
                      {c.use_pending && c.pending_after ? c.pending_after : c.after} <span className="text-xs text-muted-foreground">→ {c.href}</span>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-md border border-red-300 bg-red-50/60 p-2">
                      <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-red-700">{beforeLabel}</div>
                      <div className="text-muted-foreground">{c.before}</div>
                    </div>
                    <div className="rounded-md border border-emerald-400 bg-emerald-50/60 p-2">
                      <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-emerald-700">{afterLabel}</div>
                      {c.pending_after && !c.use_pending && (c.after ?? "").trim() === (c.before ?? "").trim() ? (
                        <div className="text-muted-foreground">
                          Stays as today unless you confirm the claim. With it: <span className="text-foreground">“{c.pending_after}”</span>
                        </div>
                      ) : (
                        <div>{c.use_pending && c.pending_after ? c.pending_after : c.after}</div>
                      )}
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
  );
}

/** Plan items no edit carried out, and edits the claims check dropped. */
export function PlanNotes({ gaps, dropped }: { gaps: string[]; dropped: Any[] }) {
  if (!gaps.length && !dropped.length) return null;
  return (
    <div className="space-y-3">
        {gaps.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <div className="font-medium">Not carried out: {gaps.length} item{gaps.length === 1 ? "" : "s"} of the page plan</div>
          <p className="text-xs text-muted-foreground">The plan in step 3 asked for these, but no edit does them. B leaves these parts as they are today; ask for a revision to have them done.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
            {gaps.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </div>
      )}
      {dropped.length > 0 && (
        <div className="rounded-lg border border-border p-3 text-sm">
          <div className="font-medium">Left as they are: {dropped.length} edit{dropped.length === 1 ? "" : "s"} the claims check rejected</div>
          <p className="text-xs text-muted-foreground">B keeps your current text in these places, so nothing unsupported goes live.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
            {dropped.map((d, i) => (
              <li key={i}>
                [{d.block_id}] “{d.after}”
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
