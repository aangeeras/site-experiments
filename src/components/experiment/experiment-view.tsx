"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X, ExternalLink, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { StatusBadge } from "./status-badge";
import { StagedProgress } from "./progress";
import { VocChoiceField, VocSummary, defaultVocChoice, vocChoiceReady, type VocChoice, type VocStatusProp } from "./voc-choice";
import { TeardownView } from "./teardown-view";
import { VariantReview } from "./variant-review";
import { DetectionNote, PracticeRun, SimulatedMonth, TestPlanPanel, TestRunPanel } from "./test-plan";
import { BeforeAfter } from "./before-after";
import { ApprovalPanel } from "./approval-panel";
import { scenarioFor } from "@/lib/workflow/simulate";
import { EngagementView } from "./engagement-view";
import type { Report } from "@/lib/workflow/report";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const WORKING = ["capturing", "assessing", "generating", "verifying"];
const STEPS = [
  { key: "input", label: "Input" },
  { key: "questions", label: "ICP & action" },
  { key: "rating", label: "Teardown" },
  { key: "variant", label: "Variant & checks" },
  { key: "approval", label: "Approval" },
  { key: "test", label: "A/B test" },
  { key: "projection", label: "Projection" },
  { key: "findings", label: "Findings" },
] as const;

// Experiments with After v1 (all industries, tested) and After v2 (one persona, a proposal).
const STEPS_TWO = [
  { key: "input", label: "Input" },
  { key: "questions", label: "Who it's for" },
  { key: "variant", label: "Before & after" },
  { key: "rating", label: "Teardown" },
  { key: "approval", label: "Approval" },
  { key: "expect", label: "What we expect" },
  { key: "sim", label: "Simulated test" },
  { key: "findings", label: "Findings" },
  { key: "real", label: "Real people (optional)" },
] as const;

function stepIndexTwo(status: string): number {
  // Shown in page order; the teardown (step 4) runs before the new versions (step 3) are written.
  switch (status) {
    case "capturing":
      return 0;
    case "needs_input":
      return 1;
    case "assessing":
      return 3;
    case "generating":
    case "verifying":
      return 2;
    case "awaiting_approval":
    case "rejected":
      return 4;
    case "active":
      return 6;
    default:
      return 7;
  }
}

const VERDICT_WORDS: Record<string, string> = {
  ship_b: "After v1 wins",
  keep_a: "Before wins",
  inconclusive: "Can't tell yet",
  insufficient_data: "Not enough visitors yet",
};

function stepIndex(status: string): number {
  switch (status) {
    case "capturing":
      return 0;
    case "needs_input":
      return 1;
    case "assessing":
      return 2;
    case "generating":
    case "verifying":
      return 3;
    case "awaiting_approval":
    case "rejected":
      return 4;
    case "active":
      return 5;
    default:
      return 7;
  }
}

const pct = (x: number | null | undefined, dp = 1) => (x == null ? "–" : `${(x * 100).toFixed(dp)}%`);
const signed = (x: number, dp = 1) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(dp)}%`;

function Section({ n, title, children, muted, id, attention }: { n: number; title: string; children: React.ReactNode; muted?: boolean; id?: string; attention?: boolean }) {
  return (
    <section id={id} className={cn("scroll-mt-4 rounded-xl border border-border bg-card/50 p-5", muted && "opacity-60", attention && "border-2 border-amber-500/70 bg-amber-500/5")}>
      <h2 className="mb-4 flex items-center gap-3 text-xl">
        <span className="flex h-6 w-6 items-center justify-center rounded-full border border-border text-xs text-muted-foreground">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Label({ tone, children }: { tone: "real" | "synthetic" | "projection" | "mock"; children: React.ReactNode }) {
  const cls = {
    real: "border-emerald-500/50 text-emerald-500",
    synthetic: "border-violet-500/50 text-violet-400",
    projection: "border-amber-500/60 text-amber-500",
    mock: "border-amber-500/60 text-amber-500",
  }[tone];
  return <span className={cn("rounded border px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wide", cls)}>{children}</span>;
}

function Verdict({ v }: { v: string }) {
  const tone =
    v === "ship_b" ? "text-emerald-500" : v === "keep_a" ? "text-foreground" : v === "inconclusive" ? "text-amber-500" : "text-muted-foreground";
  return <span className={cn("font-mono text-sm font-semibold", tone)}>{v}</span>;
}

function JevBadge({ jev }: { jev: Any }) {
  if (!jev) return null;
  return (
    <span className="inline-flex items-center gap-1.5">
      {jev.mode === "mock" && <Label tone="mock">mock</Label>}
      <span className="font-mono">P(yes) = {Number(jev.p_yes).toFixed(2)}</span>
      {jev.error && <span className="text-destructive text-xs">({jev.error})</span>}
    </span>
  );
}

/** Progress for the background steps. Stage boundaries come from the server
 *  (status / pending_step, polled every 2.5s); within a stage the bar eases
 *  forward on typical timings without ever claiming the stage is finished. */
function WorkflowProgress({ exp, revisions }: { exp: Any; revisions: Any[] }) {
  const stageStartedAt = exp.updated_at ? Date.parse(exp.updated_at) : null;
  if (exp.pending_step === "findings") {
    return (
      <div className="rounded-xl border border-border bg-muted/40 p-4">
        <StagedProgress
          stages={[
            { key: "write", label: "Writing the findings from the computed results", expectedMs: 30000 },
            { key: "audit", label: "Auditing the summary", expectedMs: 5000 },
          ]}
          current={0}
          stageStartedAt={stageStartedAt}
        />
      </div>
    );
  }
  const autoRewrites = revisions.filter((r) => String(r.feedback ?? "").startsWith("Automatic revision")).length;
  const rewriting = exp.status === "generating" && revisions.length > 0;
  // One write + check pass per revision; a rewrite in progress adds a pass.
  const passes = Math.max(1, revisions.length + (rewriting ? 1 : 0));
  // Reading the voice-of-customer analysis comes first, inside the assess step.
  const voc = exp.teardown_request?.voc;
  const readsVoc = !!voc && voc.choice !== "none";
  const stages = [
    ...(readsVoc ? [{ key: "voc", label: "Reading your voice-of-customer analysis", expectedMs: 45000 }] : []),
    {
      key: "assess",
      label: exp.teardown_request?.industry
        ? "Teardown, then the rebuilt pages: B for every industry, C for one industry"
        : "Teardown (messaging, architecture, scored checklist), then the rebuilt page",
      expectedMs: exp.teardown_request?.industry ? 300000 : 240000,
    },
  ];
  for (let p = 1; p <= passes; p++) {
    stages.push(
      { key: `gen${p}`, label: p === 1 ? (exp.teardown_request?.industry ? "Carrying version B into every section of the page" : "Writing the variant") : `Rewrite ${p}`, expectedMs: exp.teardown_request?.industry ? 90000 : 40000 },
      { key: `ver${p}`, label: p === 1 ? "Checking claims, the user flow and the projection" : `Re-check ${p}`, expectedMs: 60000 }
    );
  }
  const offset = readsVoc ? 1 : 0;
  const current =
    exp.status === "assessing"
      ? readsVoc && !voc.read_at
        ? 0
        : offset
      : offset + (exp.status === "generating" ? 1 + (passes - 1) * 2 : 2 + (Math.max(1, revisions.length) - 1) * 2);
  const lastFeedback = revisions[0]?.feedback as string | undefined;
  return (
    <div className="rounded-xl border border-border bg-muted/40 p-4">
      <StagedProgress
        stages={stages}
        current={current}
        stageStartedAt={stageStartedAt}
        detail={
          rewriting && lastFeedback?.startsWith("Automatic revision")
            ? `The claims check rejected the last draft, so I'm rewriting it (automatic rewrite ${Math.min(autoRewrites, 2)} of 2). You'll review whatever comes out.`
            : rewriting
              ? "Rewriting from your feedback."
              : "Usually 2–5 minutes on the free model. You can leave this page; it keeps running."
        }
      />
    </div>
  );
}

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

export function ExperimentView(props: {
  exp: Any;
  snap: Any;
  icps: Any[];
  revisions: Any[];
  approvals: Any[];
  audits: Any[];
  report: Report | null;
  requestDefaults?: Record<string, string>;
  vocStatus?: VocStatusProp;
}) {
  const { exp, snap, icps, revisions, approvals, report } = props;
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rev = revisions.find((r) => r.id === exp.current_revision_id) ?? null;
  const working = WORKING.includes(exp.status) || !!exp.pending_step;
  // Before / After v1 / After v2 layout; older experiments keep the original steps.
  const twoVersions = exp.assessment?.version === 1 && !!exp.teardown_request?.industry;
  const steps: ReadonlyArray<{ key: string; label: string }> = twoVersions ? STEPS_TWO : STEPS;
  const current = twoVersions ? stepIndexTwo(exp.status) : stepIndex(exp.status);
  const live = ["active", "completed", "rollout_pending", "rolled_out", "rollout_rejected"].includes(exp.status);
  const [copied, setCopied] = useState(false);

  // Poll while a step is running.
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(t);
  }, [working, router]);

  async function act(name: string, fn: () => Promise<unknown>) {
    setErr(null);
    setBusy(name);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  // ---- Step 2 state
  const ctas: Array<{ id: string; text: string; href?: string }> = exp.detected?.ctas ?? [];
  // The industry for version C (an ICP id); version B is for every industry.
  const [icpId, setIcpId] = useState<string>(exp.icp_id ?? (icps.find((i) => i.id === "growth-real-estate")?.id ?? icps[0]?.id ?? ""));
  const [ctaId, setCtaId] = useState<string>(exp.primary_cta_id ?? ctas[0]?.id ?? "");
  const [newCta, setNewCta] = useState<string>("Get started");
  const [req, setReq] = useState<Record<string, string>>(() => ({
    company_context: "",
    traffic_source_and_ad_copy: "",
    target_audience_override: "",
    primary_conversion_goal: "",
    messaging_data: "",
    competitors_to_compare_against: "",
    items_to_skip_or_add: "",
    other_instructions: "",
    additional_pages_in_scope: "",
    ...(props.requestDefaults ?? {}),
  }));
  const [action, setAction] = useState<string>(exp.intended_action ?? (ctas[0] ? `Click "${ctas[0].text}"` : `Click "Get started"`));
  const [note, setNote] = useState("");
  const [voc, setVoc] = useState<VocChoice>(() => defaultVocChoice(props.vocStatus ?? null));
  const [rolloutArm, setRolloutArm] = useState<"A" | "B">("B");

  const a = exp.assessment;
  const realRow = report?.analyses.find((r) => r.source === "real");
  const synthetic = report?.analyses.filter((r) => r.source === "synthetic") ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {/* Header + stepper */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 flex-1 truncate text-3xl">{exp.title ?? "Experiment"}</h1>
          <StatusBadge status={exp.status} />
        </div>
        <ol className="flex flex-wrap gap-1.5 text-xs">
          {steps.map((s, i) => (
            <li
              key={s.key}
              className={cn(
                "rounded-full border px-2.5 py-1",
                i < current && "border-border text-foreground/80",
                i === current && "border-foreground/40 bg-muted text-foreground font-medium",
                i > current && "border-border text-muted-foreground"
              )}
            >
              {i + 1}. {s.label}
            </li>
          ))}
        </ol>
        {working && <WorkflowProgress exp={exp} revisions={revisions} />}
        {exp.error && exp.status === "failed" && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {exp.error}
          </div>
        )}
        {exp.error && exp.status !== "failed" && working && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-600">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Retrying after a model hiccup: {exp.error}
          </div>
        )}
        {err && <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</div>}
        {exp.status === "awaiting_approval" && rev && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-amber-500/70 bg-amber-500/10 px-4 py-3 text-sm">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="flex-1">
              {twoVersions ? (
                <>
                  <b>Your approval is needed.</b> After v1 is ready: compare it with your page in step 3, then approve it in step 5 (one click), or ask for changes.
                </>
              ) : (
                <>
                  <b>Your approval is needed.</b> The new version (B) is ready: review its {rev.changes?.length ?? 0} change{rev.changes?.length === 1 ? "" : "s"} against your current page (A),
                  then approve it to start the test, or ask for a revision.
                </>
              )}
            </span>
            <a href="#variant" className="rounded-md border border-border bg-background px-3 py-1.5 hover:bg-muted">
              {twoVersions ? "Compare in step 3" : "Review the changes"}
            </a>
            <a href="#approval" className="rounded-md bg-foreground px-3 py-1.5 text-background hover:opacity-90">
              Go to approval
            </a>
          </div>
        )}
      </div>

      {/* 1. Input */}
      <Section n={1} title="Input">
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <div className="space-y-1 text-sm">
            <div>
              <span className="text-muted-foreground">Source:</span> {snap?.source_note}
            </div>
            <div className="text-muted-foreground">
              {snap?.blocks?.length ?? 0} content blocks · {ctas.length} CTAs detected · baseline sha256 {snap?.sha256?.slice(0, 12)}…
            </div>
            <a className="inline-flex items-center gap-1 text-primary hover:underline" href={`/api/experiments/${exp.id}/preview?arm=A`} target="_blank" rel="noreferrer">
              Open baseline preview <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          {snap?.image_data_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={snap.image_data_url} alt="Uploaded screenshot" className="max-h-40 rounded border border-border" />
          )}
        </div>
      </Section>

      {/* 2. Questions */}
      <Section n={2} title="Who it's for, and the main button" muted={current < 1}>
        {exp.status === "needs_input" ? (
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              act("answers", () =>
                post(
                  `/api/experiments/${exp.id}/answers`,
                  {
                    ...(ctas.length === 0 ? { new_cta_text: newCta.trim() } : { primary_cta_id: ctaId }),
                    icp_id: icpId,
                    industry: icpId,
                    intended_action: action,
                    voc,
                    teardown_request: {
                      ...Object.fromEntries(Object.entries(req).filter(([k]) => k !== "additional_pages_in_scope")),
                      additional_pages_in_scope: req.additional_pages_in_scope
                        .split(/[\s,]+/)
                        .map((u) => u.trim())
                        .filter((u) => /^https?:\/\//.test(u))
                        .slice(0, 3),
                    },
                  }
                )
              );
            }}
          >
            <VocChoiceField status={props.vocStatus ?? null} value={voc} onChange={setVoc} />
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Who are the new versions for?</legend>
              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <div className="rounded-lg border border-border p-3">
                  <div className="font-medium">Version B: every industry</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    The same page for business buyers in any industry, with a tighter product value proposition. This is the version that goes into the A/B test.
                  </div>
                </div>
                <label className="space-y-1 rounded-lg border border-border p-3">
                  <div className="font-medium">Version C: one industry</div>
                  <select
                    value={icpId}
                    onChange={(e) => setIcpId(e.target.value)}
                    aria-label="Industry for version C"
                    className="w-full rounded border border-border bg-background px-2 py-1 text-sm"
                  >
                    {icps.map((icp) => (
                      <option key={icp.id} value={icp.id}>
                        {icp.name}
                      </option>
                    ))}
                  </select>
                  <div className="text-xs text-muted-foreground">A page for that industry&apos;s buyers, previewed as a proposal (not in the test).</div>
                </label>
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Which is the page&apos;s main button? (it leads to the platform)</legend>
              <p className="-mt-1 text-xs text-muted-foreground">
                A click on it, or on a sales/contact button, counts as a conversion. The new versions choose which of the two leads, and their wording.
              </p>
              {ctas.length === 0 ? (
                <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
                  <p>
                    No button was found on this page, so there&apos;s nothing to count as a conversion yet. Name the button visitors should
                    click: it will be added at the end of <b>both</b> versions, so only the variant&apos;s other changes differ.
                  </p>
                  <Input
                    value={newCta}
                    onChange={(e) => {
                      setNewCta(e.target.value);
                      setAction(`Click "${e.target.value}"`);
                    }}
                    aria-label="Button label to add"
                    placeholder="e.g. Book a demo"
                  />
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {ctas.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() => {
                        setCtaId(c.id);
                        setAction(`Click "${c.text}"`);
                      }}
                      className={cn("rounded-full border px-3 py-1 text-sm", ctaId === c.id ? "border-foreground/40 bg-muted" : "border-border hover:bg-muted")}
                    >
                      {c.text}
                    </button>
                  ))}
                </div>
              )}
              <Input value={action} onChange={(e) => setAction(e.target.value)} aria-label="Intended action in words" />
            </fieldset>
            <details className="rounded-lg border border-border" open={!!props.requestDefaults?.company_context}>
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
                More context for the teardown <span className="font-normal text-muted-foreground">(optional; empty fields use the master prompt&apos;s defaults and are stated as assumptions)</span>
              </summary>
              <div className="grid gap-3 border-t border-border p-3 sm:grid-cols-2">
                {(
                  [
                    ["company_context", "Company context", "What the company sells and to whom", 3],
                    ["primary_conversion_goal", "Primary conversion goal", "e.g. demo booked, self-serve agent built", 1],
                    ["traffic_source_and_ad_copy", "Traffic source & ad copy", "e.g. Google ad headline, target keyword", 2],
                    ["target_audience_override", "Target audience override", "Overrides the ICP above", 2],
                    ["competitors_to_compare_against", "Competitors to compare against", "", 1],
                    ["additional_pages_in_scope", "Additional pages in scope (up to 3 URLs)", "https://…/contact-us", 1],
                    ["messaging_data", "Messaging data", "Customer interviews, reviews, sales-call notes", 3],
                    ["items_to_skip_or_add", "Checks to skip or add", 'e.g. "skip urgency", "add a check for language coverage"', 2],
                    ["other_instructions", "Other instructions", "", 1],
                  ] as const
                ).map(([key, label, ph, rows]) => (
                  <label key={key} className={cn("space-y-1 text-xs", (key === "company_context" || key === "messaging_data") && "sm:col-span-2")}>
                    <span className="font-medium">{label}</span>
                    <Textarea
                      rows={rows}
                      value={req[key]}
                      placeholder={ph}
                      onChange={(e) => setReq((r) => ({ ...r, [key]: e.target.value }))}
                      className="text-sm"
                    />
                  </label>
                ))}
              </div>
            </details>
            <Button
              type="submit"
              disabled={!icpId || (ctas.length ? !ctaId : newCta.trim().length < 2) || action.length < 3 || !vocChoiceReady(voc) || busy === "answers"}
            >
              {busy === "answers" ? "Starting…" : "Run the teardown"}
            </Button>
          </form>
        ) : exp.icp_id ? (
          <p className="text-sm">
            {exp.teardown_request?.industry ? (
              <>
                Version B: <b>every industry</b> · Version C: <b>{icps.find((i) => i.id === exp.icp_id)?.name ?? exp.icp_id}</b>
              </>
            ) : (
              <>
                ICP: <b>{icps.find((i) => i.id === exp.icp_id)?.name ?? exp.icp_id}</b>
              </>
            )}{" "}
            · Main button: <b>{exp.intended_action}</b> (block [{exp.primary_cta_id}])
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Waiting for the page to be read.</p>
        )}
      </Section>

      {/* 3. Rating (older experiments; the two-version layout shows its teardown after Before and after) */}
      {!twoVersions && (
      <Section n={3} title={a?.version === 1 || !a ? "Conversion copy teardown" : "Rating and suggested improvements"} muted={!a}>
        {!a ? (
          <p className="text-sm text-muted-foreground">{exp.status === "assessing" ? "Running the teardown…" : "Not run yet."}</p>
        ) : a.version === 1 ? (
          <div className="space-y-4">
            <VocSummary voc={exp.teardown_request?.voc} />
            <TeardownView t={a} experimentId={exp.id} />
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-end gap-6">
              <div>
                <div className="text-xs text-muted-foreground">Overall for this ICP</div>
                <div className="text-4xl font-semibold tabular-nums">
                  {Number(a.overall).toFixed(1)}
                  <span className="text-base text-muted-foreground">/10</span>
                </div>
              </div>
              <p className="flex-1 text-sm">{a.summary}</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-5">
              {Object.entries(a.scores as Record<string, number>).map(([k, v]) => (
                <div key={k} className="rounded-lg border border-border p-2">
                  <div className="text-[11px] text-muted-foreground">{k.replace(/_/g, " ")}</div>
                  <div className="text-lg font-semibold tabular-nums">{Number(v).toFixed(1)}</div>
                  <div className="mt-1 h-1.5 rounded bg-muted">
                    <div className="h-1.5 rounded bg-primary" style={{ width: `${Number(v) * 10}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Evidence for each score</summary>
              <ul className="mt-2 space-y-1">
                {a.evidence?.map((e: Any, i: number) => (
                  <li key={i}>
                    <b>{e.dimension}</b>: {e.note}
                  </li>
                ))}
              </ul>
            </details>
            <div>
              <h3 className="mb-2 text-base">Suggested improvements</h3>
              <ol className="space-y-2">
                {[...a.improvements].sort((x: Any, y: Any) => x.priority - y.priority).map((imp: Any) => (
                  <li
                    key={imp.id}
                    title={`${imp.title}\n\n${imp.detail}\n\nExpected effect: ${imp.expected_effect}`}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-sm leading-5",
                      imp.id === a.chosen_gap.improvement_id ? "border-foreground/30 bg-muted/60" : "border-border"
                    )}
                  >
                    {/* Exactly 3 lines max: title row, detail, effect. Full text on hover. */}
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate font-medium">
                        P{imp.priority} · {imp.title}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">{imp.area.replace(/_/g, " ")}</span>
                      {imp.id === a.chosen_gap.improvement_id && <span className="ml-auto shrink-0 text-xs text-muted-foreground">tested here</span>}
                    </div>
                    <p className="line-clamp-2">
                      {imp.detail} <span className="text-muted-foreground">→ {imp.expected_effect}</span>
                    </p>
                  </li>
                ))}
              </ol>
            </div>
            <div className="rounded-lg border border-border p-3 text-sm">
              <div>
                <b>Hypothesis:</b> {a.hypothesis}
              </div>
              <div className="mt-1 text-muted-foreground">
                <b>Evidence basis:</b> {a.evidence_note}
              </div>
            </div>
          </div>
        )}
      </Section>
      )}

      {twoVersions ? (
        <>
          {/* 3. Before and after */}
          <Section n={3} title="Before and after" muted={!rev} id="variant">
            {!rev ? (
              <p className="text-sm text-muted-foreground">
                {["assessing", "generating", "verifying"].includes(exp.status) ? "Writing the new versions (After v1 and After v2)…" : "Not run yet."}
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Two new versions of your page, scored with the same checklist as the teardown.</p>
                <BeforeAfter exp={exp} rev={rev} blocks={snap?.blocks ?? []} />
              </div>
            )}
          </Section>

          {/* 4. Teardown of the page today: the score, with the full analysis in one dropdown */}
          <Section n={4} title="Teardown of your page today" muted={!a}>
            {!a ? (
              <p className="text-sm text-muted-foreground">{exp.status === "assessing" ? "Running the teardown…" : "Not run yet."}</p>
            ) : (
              <div className="space-y-4">
                <VocSummary voc={exp.teardown_request?.voc} />
                <TeardownView t={a} experimentId={exp.id} compact blocks={snap?.blocks ?? []} />
              </div>
            )}
          </Section>

          {/* 5. Approval */}
          <Section n={5} title="Your approval" muted={current < 4} id="approval" attention={exp.status === "awaiting_approval" && !!rev}>
            <ApprovalPanel
              exp={exp}
              rev={rev}
              busy={busy}
              approvals={approvals}
              revisions={revisions}
              onClaim={(index, use) => act("claim", () => post(`/api/experiments/${exp.id}/claims`, { index, use }))}
              onAll={(use) => act("claim", () => post(`/api/experiments/${exp.id}/claims`, { all: true, use }))}
              onDecide={(action, n) =>
                act(action, () =>
                  post(`/api/experiments/${exp.id}/decision`, action === "revise" ? { action, content_hash: rev.content_hash, note: n } : { action, content_hash: rev.content_hash, note: n || undefined })
                )
              }
              jev={rev?.claim_check?.jev ? <JevBadge jev={rev.claim_check.jev} /> : null}
              planPanel={
                exp.decision_rule && rev ? (
                  <details className="rounded-lg border border-border">
                    <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">Test plan and decision rule (fixed when you approve)</summary>
                    <div className="border-t border-border p-3">
                      <TestPlanPanel
                        key={JSON.stringify(exp.decision_rule)}
                        exp={exp}
                        editable={exp.status === "awaiting_approval"}
                        onSave={(plan) => act("plan", () => post(`/api/experiments/${exp.id}/plan`, plan))}
                      />
                    </div>
                  </details>
                ) : null
              }
            />
          </Section>

          {/* 6. What we expect */}
          <Section n={6} title="What we expect" muted={!rev?.projection?.relative_lift}>
            {!rev?.projection?.relative_lift || !exp.decision_rule ? (
              <p className="text-sm text-muted-foreground">Estimated once After v1 is checked.</p>
            ) : (
              <div className="space-y-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <Label tone="projection">estimate, not data</Label> A guess from the checklist scores in step 3, before any test.
                </p>
                <SimulatedMonth
                  plain
                  rule={exp.decision_rule}
                  projB={rev.projection}
                  projC={exp.assessment?.rebuild_industry?.status === "ok" ? exp.assessment.rebuild_industry.projection : null}
                  industry={exp.assessment?.rebuild_industry?.industry?.name ?? null}
                />
                {rev.projection.baseline_pct !== undefined && (
                  <details className="rounded-lg border border-border">
                    <summary className="cursor-pointer select-none px-3 py-2 font-medium">How this estimate is made</summary>
                    <p className="border-t border-border p-3 text-muted-foreground">
                      After v1&apos;s copy was re-scored with the same checklist as the teardown ({rev.projection.baseline_pct}% → {rev.projection.variant_pct}%, {rev.projection.delta_pts >= 0 ? "+" : ""}
                      {rev.projection.delta_pts} points), and each 10 points is assumed to move clicks by {pct(rev.projection.assumptions.lift_per_10pts, 0)}, ±
                      {pct(rev.projection.assumptions.uncertainty, 0)}, capped at ±{pct(rev.projection.assumptions.cap, 0)}. Before&apos;s {pct(rev.projection.projected_rate.baseline)} is the rate
                      you set in the test plan. It inherits the scoring model&apos;s biases; only a test shows the real effect.
                    </p>
                  </details>
                )}
              </div>
            )}
          </Section>

          {/* 7. Simulated test */}
          <Section n={7} title="Simulated test" muted={!exp.decision_rule}>
            {!exp.decision_rule ? (
              <p className="text-sm text-muted-foreground">Available once After v1 is ready.</p>
            ) : (
              <div className="space-y-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <Label tone="synthetic">simulated</Label> Watch the A/B test run on simulated visitors, to see how it behaves and what the decision rule would say. Nothing here is real data.
                </p>
                <PracticeRun rule={exp.decision_rule} />
                <DetectionNote rule={exp.decision_rule} />
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3">
                  <span className="flex-1">
                    <b>Example results for the report</b> (the clear-win and inconclusive demos): stored apart from real visitors, labelled simulated, and shown in step 8.
                  </span>
                  {live ? (
                    <>
                      <Button variant="outline" size="sm" disabled={!!busy} onClick={() => act("sim-clear", () => post(`/api/experiments/${exp.id}/simulate`, { scenario: "clear" }))}>
                        {busy === "sim-clear" ? "Adding…" : `Add a clear win (After v1 truly +${pct(scenarioFor("clear", exp.decision_rule).lift, 0)})`}
                      </Button>
                      <Button variant="outline" size="sm" disabled={!!busy} onClick={() => act("sim-inc", () => post(`/api/experiments/${exp.id}/simulate`, { scenario: "inconclusive" }))}>
                        {busy === "sim-inc" ? "Adding…" : `Add an inconclusive one (+${pct(scenarioFor("inconclusive", exp.decision_rule).lift, 0)})`}
                      </Button>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Available once you approve After v1.</span>
                  )}
                </div>
              </div>
            )}
          </Section>

          {/* 8. Findings and decision */}
          <Section n={8} title="Findings and decision" muted={!live}>
            {!live || !report ? (
              <p className="text-sm text-muted-foreground">Available once you approve After v1. The results of the example runs in step 7, and of any real people in step 9, appear here.</p>
            ) : (
              <div className="space-y-4 text-sm">
                <p className="text-muted-foreground">What the test showed, and whether After v1 should replace your page on the test link.</p>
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
                    {[...(realRow ? [realRow] : []), ...synthetic].map((r) => {
                      const none = r.source === "real" && r.analysis.A.exposures + r.analysis.B.exposures === 0;
                      return (
                        <tr key={`${r.source}${r.scenario}`} className="border-t border-border align-top">
                          <td className="py-2 pr-3">
                            <Label tone={r.source === "real" ? "real" : "synthetic"}>{r.source === "real" ? "real people" : "simulated"}</Label>{" "}
                            {r.source === "real" ? "" : r.scenario === "clear" ? "clear win" : r.scenario === "inconclusive" ? "inconclusive" : r.scenario}
                          </td>
                          {none ? (
                            <td colSpan={3} className="py-2 text-muted-foreground">
                              No real visitors yet (optional, step 9).
                            </td>
                          ) : (
                            <>
                              <td className="py-2 pr-3 tabular-nums">
                                {pct(r.analysis.A.rate, 1)}
                                <div className="text-xs text-muted-foreground">
                                  {r.analysis.A.conversions} of {r.analysis.A.exposures}
                                </div>
                              </td>
                              <td className="py-2 pr-3 tabular-nums">
                                {pct(r.analysis.B.rate, 1)}
                                <div className="text-xs text-muted-foreground">
                                  {r.analysis.B.conversions} of {r.analysis.B.exposures}
                                </div>
                              </td>
                              <td className="py-2">
                                <b>{VERDICT_WORDS[r.analysis.verdict] ?? r.analysis.verdict}</b>
                                {r.analysis.verdict !== "insufficient_data" && <> · {pct(r.analysis.p_b_better, 0)} sure After v1 is better</>}
                                <div className="text-xs text-muted-foreground">
                                  Difference {signed(r.analysis.diff, 1)} (95% range {signed(r.analysis.ci95[0], 1)} to {signed(r.analysis.ci95[1], 1)})
                                </div>
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {[...(realRow ? [realRow] : []), ...synthetic].some((r) => r.analysis.A.exposures + r.analysis.B.exposures > 0) && (
                  <details className="rounded-lg border border-border">
                    <summary className="cursor-pointer select-none px-3 py-2 font-medium">Which button people clicked, and how far they read</summary>
                    <div className="space-y-3 border-t border-border p-3">
                      {[...(realRow ? [realRow] : []), ...synthetic].map((r) => (
                        <EngagementView key={`eng-${r.source}${r.scenario}`} row={r} />
                      ))}
                    </div>
                  </details>
                )}
                {exp.findings ? (
                  <div className="space-y-2 rounded-lg border border-border p-3">
                    <div className="font-medium">{exp.findings.headline}</div>
                    <p>
                      <Label tone="real">real</Label> {exp.findings.real_evidence}
                    </p>
                    <p>
                      <Label tone="synthetic">simulated</Label> {exp.findings.simulated}
                    </p>
                    <p>
                      <Label tone="projection">estimate</Label> {exp.findings.projection}
                    </p>
                    <p>
                      <b>Recommendation:</b> {exp.findings.recommendation}
                    </p>
                    {exp.findings.caveats?.length > 0 && (
                      <ul className="list-disc pl-5 text-muted-foreground">
                        {exp.findings.caveats.map((c: string, i: number) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" disabled={!!busy || !!exp.pending_step} onClick={() => act("findings", () => post(`/api/experiments/${exp.id}/findings`, {}))}>
                    {exp.pending_step === "findings" ? "Writing the report…" : exp.findings ? "Rewrite the summary report" : "Write the summary report"}
                  </Button>
                  <a href={`/api/experiments/${exp.id}/findings`} target="_blank" rel="noreferrer">
                    <Button variant="ghost">Download report</Button>
                  </a>
                  {(exp.status === "active" || exp.status === "completed") && (
                    <Button
                      disabled={!!busy}
                      onClick={() =>
                        act("rollout", async () => {
                          if (exp.status === "active") await post(`/api/experiments/${exp.id}/decision`, { action: "stop" });
                          await post(`/api/experiments/${exp.id}/decision`, { action: "request_rollout" });
                        })
                      }
                    >
                      Choose the winner (needs approval)
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Choosing a winner ends the test and affects the test link only. Your real website is never changed from here.
                </p>
                {exp.status === "rollout_pending" && rev && (
                  <div className="space-y-2 rounded-lg border-2 border-amber-500/60 p-3">
                    <div className="font-medium">Which version should the test link show from now on?</div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(["A", "B"] as const).map((arm) => (
                        <button
                          key={arm}
                          type="button"
                          onClick={() => setRolloutArm(arm)}
                          className={cn("rounded-full border px-3 py-1", rolloutArm === arm ? "border-foreground/60 bg-muted font-medium" : "border-border")}
                        >
                          {arm === "A" ? "Before (keep your page)" : "After v1"}
                        </button>
                      ))}
                    </div>
                    {(!realRow || realRow.analysis.verdict !== "ship_b") && rolloutArm === "B" && (
                      <p className="text-xs text-amber-700">
                        Real visitors haven&apos;t shown After v1 wins{realRow ? ` (${VERDICT_WORDS[realRow.analysis.verdict] ?? realRow.analysis.verdict})` : ""}. Simulated results are not evidence.
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        disabled={!!busy}
                        onClick={() =>
                          act("approve_rollout", () =>
                            post(`/api/experiments/${exp.id}/decision`, { action: "approve_rollout", content_hash: rev.content_hash, arm: rolloutArm, note: note || undefined })
                          )
                        }
                      >
                        Approve: show {rolloutArm === "A" ? "Before" : "After v1"}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={!!busy}
                        onClick={() => act("reject_rollout", () => post(`/api/experiments/${exp.id}/decision`, { action: "reject_rollout", content_hash: rev.content_hash }))}
                      >
                        Not now
                      </Button>
                    </div>
                  </div>
                )}
                {exp.status === "rolled_out" && (
                  <p>
                    The test link now shows <b>{exp.rollout_arm === "B" ? "After v1" : "Before"}</b> to everyone. Changing your real website is a separate, manual step.
                  </p>
                )}
              </div>
            )}
          </Section>

          {/* 9. Optional: real people */}
          <Section n={9} title="Optional: try it with real people" muted={!live}>
            {!live ? (
              <p className="text-sm text-muted-foreground">
                Available once you approve After v1: share the test link with a focus group or colleagues, and each person sees Before or After v1.
              </p>
            ) : (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  Share this link with a focus group or colleagues. Each person sees Before or After v1 at random, and keeps seeing it. A click on either next step (build an agent, or
                  talk to sales) counts.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      await navigator.clipboard?.writeText(`${window.location.origin}/x/${exp.id}`);
                      setCopied(true);
                    }}
                  >
                    {copied ? "Copied" : "Copy test link"}
                  </Button>
                  <a href={`/api/experiments/${exp.id}/preview?arm=A`} target="_blank" rel="noreferrer">
                    <Button variant="outline" size="sm">
                      Preview Before
                    </Button>
                  </a>
                  <a href={rev ? `/api/experiments/${exp.id}/preview?arm=B&rev=${rev.id}` : "#"} target="_blank" rel="noreferrer">
                    <Button variant="outline" size="sm">
                      Preview After v1
                    </Button>
                  </a>
                  <span className="text-muted-foreground">
                    So far: {realRow?.analysis.A.exposures ?? 0} people saw Before ({realRow?.analysis.A.conversions ?? 0} clicked) · {realRow?.analysis.B.exposures ?? 0} saw After v1 (
                    {realRow?.analysis.B.conversions ?? 0} clicked)
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  With a few dozen people you&apos;ll only see very big differences: treat it as a gut check, not proof. Previews don&apos;t count as visits.
                  {exp.status !== "active" && " The test has ended, so new visits aren't counted."}
                </p>
              </div>
            )}
          </Section>
        </>
      ) : (
        <>
      {/* 4. Variant */}
      <Section n={4} title="The new version (B): what changes, and the checks" muted={!rev} id="variant">
        {!rev ? (
          <p className="text-sm text-muted-foreground">{["generating", "verifying"].includes(exp.status) ? "Writing and checking the variant…" : "No variant yet."}</p>
        ) : (
          <div className="space-y-5">
            <div className="text-xs text-muted-foreground">
              Revision {rev.rev_no} · content hash <span className="font-mono">{rev.content_hash.slice(0, 16)}…</span>
              {rev.feedback && <> · written from reviewer feedback: “{rev.feedback}”</>}
            </div>
            <VariantReview
              exp={exp}
              rev={rev}
              blocks={snap?.blocks ?? []}
              editable={exp.status === "awaiting_approval"}
              busy={busy}
              onClaim={(index, use) => act("claim", () => post(`/api/experiments/${exp.id}/claims`, { index, use }))}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border p-3 text-sm">
                <h3 className="mb-2 text-lg">D1 · Only supported claims?</h3>
                {!rev.claim_check ? (
                  <p className="text-muted-foreground">Pending…</p>
                ) : (
                  <ul className="space-y-1">
                    <li>
                      Rules: {rev.claim_check.rules.pass ? "no hard flags" : "FLAGGED"}{" "}
                      {rev.claim_check.rules.hits.length > 0 && (
                        <span className="text-xs text-muted-foreground">({rev.claim_check.rules.hits.map((h: Any) => `${h.kind}: ${h.token}`).join("; ")})</span>
                      )}
                    </li>
                    <li>
                      LLM judge: {rev.claim_check.llm.supported ? "supported" : "unsupported"}
                      {rev.claim_check.llm.unsupported?.map((u: Any, i: number) => (
                        <div key={i} className="text-xs text-muted-foreground">
                          [{u.block_id}] {u.text}: {u.why}
                        </div>
                      ))}
                    </li>
                    <li>
                      Jev audit: <JevBadge jev={rev.claim_check.jev} />
                    </li>
                    <li className="pt-1">
                      Decision:{" "}
                      <b className={rev.claim_check.final === "yes" ? "text-emerald-500" : rev.claim_check.final === "no" ? "text-destructive" : "text-amber-500"}>
                        {rev.claim_check.final === "needs_human" ? "needs your review" : rev.claim_check.final}
                      </b>
                    </li>
                  </ul>
                )}
              </div>
              <div className="rounded-lg border border-border p-3 text-sm">
                <h3 className="mb-2 text-lg">Functional check (user flow)</h3>
                {!rev.functional_check ? (
                  <p className="text-muted-foreground">Pending…</p>
                ) : (
                  <ul className="space-y-1">
                    {rev.functional_check.arms.map((arm: Any) =>
                      arm.checks.map((c: Any, i: number) => (
                        <li key={`${arm.arm}${i}`} className="flex items-start gap-2">
                          {c.ok ? <Check className="mt-0.5 h-4 w-4 text-emerald-500" /> : <X className="mt-0.5 h-4 w-4 text-destructive" />}
                          <span>
                            {arm.arm}: {c.name}
                            {c.detail && <span className="text-xs text-muted-foreground"> · {c.detail}</span>}
                          </span>
                        </li>
                      ))
                    )}
                    <li className="pt-1 text-xs text-muted-foreground">{rev.functional_check.note}</li>
                  </ul>
                )}
              </div>
            </div>
            {exp.decision_rule && (
              <TestPlanPanel
                key={JSON.stringify(exp.decision_rule)}
                exp={exp}
                editable={exp.status === "awaiting_approval"}
                onSave={(plan) => act("plan", () => post(`/api/experiments/${exp.id}/plan`, plan))}
              />
            )}
          </div>
        )}
      </Section>

      {/* 5. Approval */}
      <Section
        n={5}
        title={exp.status === "awaiting_approval" && rev ? "Your approval is needed" : "Human approval"}
        muted={current < 4}
        id="approval"
        attention={exp.status === "awaiting_approval" && !!rev}
      >
        {exp.status === "awaiting_approval" && rev ? (
          <div className="space-y-3">
            {rev.claim_check?.final !== "yes" && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                The claims check did not return a clean yes ({rev.claim_check?.final ?? "pending"}). Read the diff before approving, or request a revision.
              </div>
            )}
            {rev.functional_check && !rev.functional_check.passed && (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                The functional check failed, so the database will refuse activation. Request a revision.
              </div>
            )}
            <p className="text-sm">
              Approving starts the A/B test: visitors see A (your current page) or B (the new version in step 4) at random. Not happy with B? Write what to change and
              click <b>Request revision</b>, and a new B is written from your note.
            </p>
            <Textarea placeholder="Note (required for a revision request)" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!!busy}
                onClick={() => act("approve", () => post(`/api/experiments/${exp.id}/decision`, { action: "approve", content_hash: rev.content_hash, note: note || undefined }))}
              >
                {busy === "approve" ? "Activating…" : `Approve revision ${rev.rev_no} and start test`}
              </Button>
              <Button
                variant="outline"
                disabled={!!busy || note.trim().length < 3}
                onClick={() => act("revise", () => post(`/api/experiments/${exp.id}/decision`, { action: "revise", content_hash: rev.content_hash, note }))}
              >
                Request revision
              </Button>
              <Button
                variant="destructive"
                disabled={!!busy}
                onClick={() => act("reject", () => post(`/api/experiments/${exp.id}/decision`, { action: "reject", content_hash: rev.content_hash, note: note || undefined }))}
              >
                Reject
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Approval is tied to content hash {rev.content_hash.slice(0, 12)}…. Any revision gets a new hash and needs a fresh approval; the database checks this before activating.
            </p>
          </div>
        ) : exp.status === "rejected" ? (
          <p className="text-sm">Rejected. The variant stays inactive; the sandbox serves the baseline only.</p>
        ) : current < 4 ? (
          <p className="text-sm text-muted-foreground">The workflow pauses here for your decision.</p>
        ) : null}
        {approvals.length > 0 && (
          <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
            {approvals.map((ap) => (
              <li key={ap.id}>
                {new Date(ap.created_at).toLocaleString()} · {ap.kind} · <b>{ap.decision}</b> · rev {revisions.find((r) => r.id === ap.revision_id)?.rev_no ?? "?"} · hash{" "}
                {ap.content_hash.slice(0, 10)}…{ap.note ? ` · “${ap.note}”` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* 6. A/B test */}
      <Section n={6} title="A/B test (sandbox)" muted={current < 5}>
        {current < 5 ? (
          <p className="text-sm text-muted-foreground">Starts only after approval.</p>
        ) : (
          <div className="space-y-4 text-sm">
            <p>
              Sandbox URL:{" "}
              <a className="text-primary hover:underline" href={`/x/${exp.id}`} target="_blank" rel="noreferrer">
                /x/{exp.id}
              </a>{" "}
              · each visitor gets a stable arm (cookie + hash), exposures are recorded on page load, conversions on the primary CTA click.
            </p>
            <TestRunPanel
              exp={exp}
              realRow={realRow ?? null}
              busy={busy}
              onSimulate={(scenario) => act(scenario === "clear" ? "sim-clear" : "sim-inc", () => post(`/api/experiments/${exp.id}/simulate`, { scenario }))}
            />
            {exp.status === "active" && (
              <div className="flex justify-end">
                <Button disabled={!!busy} onClick={() => act("stop", () => post(`/api/experiments/${exp.id}/decision`, { action: "stop" }))}>
                  Stop test
                </Button>
              </div>
            )}
          </div>
        )}
      </Section>

      {/* 7. Projection */}
      <Section n={7} title="Projected improvement" muted={!rev?.projection?.relative_lift}>
        {!rev?.projection?.relative_lift ? (
          <p className="text-sm text-muted-foreground">Computed when the variant is checked.</p>
        ) : (
          <div className="space-y-3 text-sm">
            {exp.decision_rule && (
              <SimulatedMonth
                rule={exp.decision_rule}
                projB={rev.projection}
                projC={exp.assessment?.rebuild_industry?.status === "ok" ? exp.assessment.rebuild_industry.projection : null}
                industry={exp.assessment?.rebuild_industry?.industry?.name ?? null}
              />
            )}
            {rev.projection.baseline_pct !== undefined ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Label tone="projection">Projection, not evidence</Label>
                  <span>
                    Checklist score {rev.projection.baseline_pct}% → {rev.projection.variant_pct}% ({rev.projection.delta_pts >= 0 ? "+" : ""}
                    {rev.projection.delta_pts} pts)
                  </span>
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {signed(rev.projection.relative_lift.low)} to {signed(rev.projection.relative_lift.high)}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">projected relative change in conversion rate (mid {signed(rev.projection.relative_lift.mid)})</span>
                </div>
                <p className="text-muted-foreground">
                  The variant&apos;s copy checks (requirements 1–6) were re-scored with the same master prompt; Form Design rows carry over. At an assumed{" "}
                  {pct(rev.projection.projected_rate.baseline)} baseline: {pct(rev.projection.projected_rate.low, 2)}–{pct(rev.projection.projected_rate.high, 2)}. Assumes{" "}
                  {pct(rev.projection.assumptions.lift_per_10pts, 0)} relative lift per 10 checklist points, ±{pct(rev.projection.assumptions.uncertainty, 0)}, capped at ±
                  {pct(rev.projection.assumptions.cap, 0)}. It inherits the scoring model&apos;s biases.
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {Object.entries(rev.projection.by_pillar as Record<string, Any>).map(([k, v]) => (
                    <div key={k} className="rounded border border-border p-2 text-xs">
                      <div className="text-muted-foreground">{k}</div>
                      <div className="tabular-nums">
                        {v.baseline === null ? "N/A" : `${Math.round(v.baseline)}%`} → {v.variant === null ? "N/A" : `${Math.round(v.variant)}%`}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Label tone="projection">Projection, not evidence</Label>
                  <span>
                    Rubric score {rev.projection.baseline_weighted} → {rev.projection.variant_weighted}
                  </span>
                </div>
                <div className="text-2xl font-semibold tabular-nums">
                  {signed(rev.projection.relative_lift.low)} to {signed(rev.projection.relative_lift.high)}
                </div>
              </>
            )}
          </div>
        )}
      </Section>

      {/* 8. Findings */}
      <Section n={8} title="Findings and rollout" muted={current < 5}>
        {current < 5 || !report ? (
          <p className="text-sm text-muted-foreground">Available once the test is running.</p>
        ) : (
          <div className="space-y-4 text-sm">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Data</th>
                    <th className="py-1 pr-3">A rate</th>
                    <th className="py-1 pr-3">B rate</th>
                    <th className="py-1 pr-3">Diff (95% CI)</th>
                    <th className="py-1 pr-3">P(B&gt;A)</th>
                    <th className="py-1">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {[...(realRow ? [realRow] : []), ...synthetic].map((r) => (
                    <tr key={`${r.source}${r.scenario}`} className="border-t border-border align-top">
                      <td className="py-2 pr-3">
                        <Label tone={r.source === "real" ? "real" : "synthetic"}>{r.source}</Label>
                        <div className="mt-1 text-xs text-muted-foreground">{r.label}</div>
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {pct(r.analysis.A.rate, 2)}
                        <div className="text-xs text-muted-foreground">
                          {r.analysis.A.conversions}/{r.analysis.A.exposures}
                        </div>
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {pct(r.analysis.B.rate, 2)}
                        <div className="text-xs text-muted-foreground">
                          {r.analysis.B.conversions}/{r.analysis.B.exposures}
                        </div>
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {signed(r.analysis.diff, 2)}
                        <div className="text-xs text-muted-foreground">
                          {signed(r.analysis.ci95[0], 2)} to {signed(r.analysis.ci95[1], 2)}
                        </div>
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{r.analysis.p_b_better.toFixed(3)}</td>
                      <td className="py-2">
                        <Verdict v={r.analysis.verdict} />
                        <div className="text-xs text-muted-foreground">{r.analysis.reason}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {[...(realRow ? [realRow] : []), ...synthetic].map((r) => (
              <EngagementView key={`eng-${r.source}${r.scenario}`} row={r} />
            ))}

            {exp.findings ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <div className="font-medium">{exp.findings.headline}</div>
                <p>
                  <Label tone="real">real</Label> {exp.findings.real_evidence}
                </p>
                <p>
                  <Label tone="synthetic">synthetic</Label> {exp.findings.simulated}
                </p>
                <p>
                  <Label tone="projection">projection</Label> {exp.findings.projection}
                </p>
                <p>
                  <b>Recommendation:</b> {exp.findings.recommendation}
                </p>
                {exp.findings.caveats?.length > 0 && (
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {exp.findings.caveats.map((c: string, i: number) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                )}
                <div className="text-xs text-muted-foreground">
                  D3 audit (narrative claims no more than the stats): <b>{exp.findings.audit?.final}</b> · <JevBadge jev={exp.findings.audit?.jev} />
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!!busy || !!exp.pending_step} onClick={() => act("findings", () => post(`/api/experiments/${exp.id}/findings`, {}))}>
                {exp.pending_step === "findings" ? "Writing findings…" : exp.findings ? "Rewrite findings" : "Write findings"}
              </Button>
              <a href={`/api/experiments/${exp.id}/findings`} target="_blank" rel="noreferrer">
                <Button variant="ghost">Export Markdown</Button>
              </a>
              {exp.status === "completed" && (
                <Button disabled={!!busy} onClick={() => act("rollout", () => post(`/api/experiments/${exp.id}/decision`, { action: "request_rollout" }))}>
                  Request rollout
                </Button>
              )}
            </div>

            {exp.status === "rollout_pending" && rev && (
              <div className="space-y-2 rounded-lg border border-amber-500/50 p-3">
                <div className="font-medium">Rollout needs approval</div>
                <div className="flex flex-wrap items-center gap-2">
                  Roll out:
                  {(["A", "B"] as const).map((arm) => (
                    <button
                      key={arm}
                      type="button"
                      onClick={() => setRolloutArm(arm)}
                      className={cn("rounded-full border px-3 py-1", rolloutArm === arm ? "border-foreground/40 bg-muted" : "border-border")}
                    >
                      {arm === "A" ? "A (keep baseline)" : "B (variant)"}
                    </button>
                  ))}
                </div>
                {realRow && realRow.analysis.verdict !== "ship_b" && rolloutArm === "B" && (
                  <p className="text-xs text-amber-500">The real-traffic verdict is “{realRow.analysis.verdict}”, not ship_b. Synthetic results are not evidence.</p>
                )}
                <div className="flex gap-2">
                  <Button
                    disabled={!!busy}
                    onClick={() =>
                      act("approve_rollout", () =>
                        post(`/api/experiments/${exp.id}/decision`, { action: "approve_rollout", content_hash: rev.content_hash, arm: rolloutArm, note: note || undefined })
                      )
                    }
                  >
                    Approve rollout of {rolloutArm}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={!!busy}
                    onClick={() => act("reject_rollout", () => post(`/api/experiments/${exp.id}/decision`, { action: "reject_rollout", content_hash: rev.content_hash }))}
                  >
                    Reject rollout
                  </Button>
                </div>
              </div>
            )}
            {exp.status === "rolled_out" && (
              <p>
                Rolled out arm <b>{exp.rollout_arm}</b> in the sandbox (100% of /x traffic). Deploying to the real site is a separate, manual step.
              </p>
            )}
          </div>
        )}
      </Section>
        </>
      )}
    </div>
  );
}
