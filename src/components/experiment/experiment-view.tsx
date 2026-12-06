"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X, ExternalLink, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { BRAND_BUTTON, CARD, SELECTABLE, SELECTED, cn } from "@/lib/utils";
import { StatusBadge } from "./status-badge";
import { Gateway } from "@/components/gateway";
import { StagedProgress } from "./progress";
import { VocChoiceField, VocSummary, defaultVocChoice, vocChoiceReady, type VocChoice, type VocStatusProp } from "./voc-choice";
import { TeardownView } from "./teardown-view";
import { VariantReview } from "./variant-review";
import { SimulatedMonth, TestPlanPanel, TestRunPanel } from "./test-plan";
import { SimulatedTest } from "./simulated-test";
import { BeforeAfter } from "./before-after";
import { ApprovalPanel } from "./approval-panel";
import { GROUPS, INDUSTRIES, findPersona, personaId, type BuyerGroup } from "@/lib/workflow/personas";
import { EngagementView } from "./engagement-view";
import type { Report } from "@/lib/workflow/report";
import type { ResearchSummary } from "@/lib/workflow/research";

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
    default:
      return 6;
  }
}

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
    <section id={id} className={cn("scroll-mt-4 rounded-2xl border border-border p-5", CARD, muted && "opacity-60", attention && "border-2 border-amber-500/70 bg-none bg-amber-500/5")}>
      <h2 className="mb-4 flex items-center gap-3 text-xl">
        <Gateway size={28} className="text-xs font-semibold text-[#252a6b]">
          {n}
        </Gateway>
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
  research?: ResearchSummary | null;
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
  const icpId: string = exp.icp_id ?? icps[0]?.id ?? "";
  // After v2's reader: an industry and a buyer group from the built-in research.
  // No preselected reader: the person picks After v2's industry and group.
  const [industryId, setIndustryId] = useState<string>("");
  const [group, setGroup] = useState<BuyerGroup | null>(null);
  const personaKey = industryId && group ? personaId(industryId, group) : "";
  // The main button: the first short one on the page that isn't a sales/contact button (not a banner link).
  const isSales = (t: string) => /\b(contact|talk to|sales|book a (demo|call|meeting)|request a demo|get in touch|speak)\b/i.test(t);
  const mainCta = ctas.find((c) => !isSales(c.text) && c.text.length <= 40) ?? ctas.find((c) => !isSales(c.text)) ?? ctas[0] ?? null;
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
      <Section n={2} title="Who it's for" muted={current < 1}>
        {exp.status === "needs_input" ? (
          <form
            className="space-y-6"
            onSubmit={(e) => {
              e.preventDefault();
              const persona = findPersona(personaKey);
              act("answers", () =>
                post(`/api/experiments/${exp.id}/answers`, {
                  // The page's main button is found automatically: the first one that isn't a sales/contact button.
                  ...(mainCta ? { primary_cta_id: mainCta.id } : { new_cta_text: newCta.trim() }),
                  icp_id: persona?.industry.icp_id ?? icpId,
                  industry: personaKey,
                  intended_action: mainCta ? `Click "${mainCta.text}"` : `Click "${newCta.trim()}"`,
                  voc,
                  teardown_request: { company_context: req.company_context },
                })
              );
            }}
          >
            <VocChoiceField status={props.vocStatus ?? null} value={voc} onChange={setVoc} summary={props.research} />

            <div className="space-y-2">
              <div className="text-sm font-medium">The agent writes two new versions of this page</div>
              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="font-semibold">
                    After v1 · for all industries <span className="ml-1 rounded border border-sky-300 bg-sky-50 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase text-sky-700">A/B tested</span>
                  </div>
                  <p className="mt-1">Keeps the page&apos;s broad goal of speaking to buyers in every industry, and tightens the copy so it works better for all of them. This is the version we test against your current page.</p>
                </div>
                <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-3">
                  <div className="font-semibold">
                    After v2 · for one industry <span className="ml-1 rounded border border-amber-500 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase text-amber-700">a proposal</span>
                  </div>
                  <p className="mt-1">The same page rewritten for one industry and the people you pick below: for example a ready-made page for a real-estate campaign. Not tested here.</p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium">After v2 is for</div>
              <label className="flex items-center gap-3 text-sm">
                Industry
                <select
                  value={industryId}
                  onChange={(e) => setIndustryId(e.target.value)}
                  aria-label="Industry for After v2"
                  className="min-w-56 rounded-md border border-border bg-background px-2 py-1.5"
                >
                  <option value="" disabled>
                    Choose an industry
                  </option>
                  {INDUSTRIES.map((ind) => (
                    <option key={ind.id} value={ind.id}>
                      {ind.name}
                    </option>
                  ))}
                </select>
              </label>
              {industryId && (
              <>
              <div className="text-sm">
                Who in {INDUSTRIES.find((i) => i.id === industryId)?.name.toLowerCase()} <span className="text-muted-foreground">(job titles from the built-in research)</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {(["executive", "champion"] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroup(g)}
                    className={cn("rounded-xl border p-3 text-left text-sm", SELECTABLE, group === g ? SELECTED : "border-border")}
                  >
                    <div className="font-semibold">
                      {GROUPS[g].name}: {INDUSTRIES.find((i) => i.id === industryId)?.titles[g].join(", ")}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{GROUPS[g].line}</div>
                  </button>
                ))}
              </div>
              </>
              )}
            </div>

            {!mainCta && (
              <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
                <p>
                  No button was found on this page, so there&apos;s nothing to count as a conversion yet. Name the button visitors should click: it&apos;s added at the end of
                  both versions.
                </p>
                <Input value={newCta} onChange={(e) => setNewCta(e.target.value)} aria-label="Button label to add" placeholder="e.g. Book a demo" />
              </div>
            )}

            <label className="block space-y-1 text-sm">
              <span className="font-medium">
                Anything else the agent should know? <span className="font-normal text-muted-foreground">(optional)</span>
              </span>
              <Textarea
                rows={3}
                value={req.company_context}
                placeholder="For example: a product fact that isn't on the page, a claim to avoid, an upcoming launch."
                onChange={(e) => setReq((r) => ({ ...r, company_context: e.target.value }))}
              />
              <span className="block text-xs text-muted-foreground">For example: a product fact that isn&apos;t on the page, a claim to avoid, an upcoming launch.</span>
            </label>

            <Button type="submit" className={BRAND_BUTTON} disabled={!personaKey || (!mainCta && newCta.trim().length < 2) || !vocChoiceReady(voc) || busy === "answers"}>
              {busy === "answers" ? "Starting…" : "Run the teardown"}
            </Button>
          </form>
        ) : exp.icp_id ? (
          <p className="text-sm">
            {exp.teardown_request?.industry ? (
              <>
                After v1: <b>All industries</b> · After v2:{" "}
                <b>
                  {(() => {
                    const p = findPersona(exp.teardown_request.industry);
                    return p ? `${p.industry.name}, ${GROUPS[p.group].name.toLowerCase()}` : icps.find((i) => i.id === exp.icp_id)?.name ?? exp.icp_id;
                  })()}
                </b>
              </>
            ) : (
              <>
                ICP: <b>{icps.find((i) => i.id === exp.icp_id)?.name ?? exp.icp_id}</b>
              </>
            )}{" "}
            · Conversion: <b>{exp.intended_action.replace(/^Click /, "a click on ")}</b>{" "}
            <span className="text-muted-foreground">(the page&apos;s main button, found automatically)</span>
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

          {/* 7. Simulated test: the last step (results, report and the winner's approval are part of it) */}
          <Section n={7} title="Simulated test" muted={!live}>
            {!exp.decision_rule ? (
              <p className="text-sm text-muted-foreground">Available once After v1 is ready.</p>
            ) : (
              <SimulatedTest exp={exp} rev={rev} rows={report?.analyses ?? []} live={live} />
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
