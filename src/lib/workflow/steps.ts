import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "@/lib/supabase/service";
import { contentHash } from "@/lib/hash";
import { jsonCall } from "@/lib/llm";
import { jevDecide } from "@/lib/jev";
import { icpForPrompt, type Icp } from "./assess";
import { extractBlocks, type Block } from "./blocks";
import { decideClaimsSupported } from "./claims";
import { generateVariant } from "./generate";
import { applyChanges, liveText, withAddedIds, type AppliedChange } from "./variant";
import { functionalCheck } from "./functional";
import { projectFromChecklist } from "./projection";
import { rebuildSafely, runTeardown, rescoreChecks, type TeardownInput } from "./teardown/run";
import { buildSystemPrompt } from "./prompt";
import { ALL_INDUSTRIES, industryOf } from "./audience";
import { personaIcp } from "./personas";
import { destinationsOf } from "./destinations";
import { rebuildToHtml } from "./rebuild-page";
import { summarizeHtml } from "./teardown/pages";
import { TeardownRequestSchema } from "./teardown/request";
import { rollup } from "./teardown/rollup";
import type { Teardown } from "./teardown/schemas";
import { makeDecisionRule, type DecisionRule } from "./stats";
import { FindingsSchema } from "./schemas";
import { loadReport } from "./report";
import { prepareVoc, readVoc } from "@/lib/voc";

// The workflow as a set of short, idempotent steps. A driver (in-process on
// Railway, Cloudflare Queue on Workers) calls advanceOnce(); each step does its
// work, then sets the next pending_step. Approval is not a step: the workflow
// stops at awaiting_approval and only a human action moves it on.

export type StepName = "assess" | "generate" | "verify" | "findings";
const LEASE_SECONDS = 600;
const MAX_ATTEMPTS = 3;
const MAX_AUTO_REVISIONS = 2;

type Exp = {
  id: string;
  status: string;
  icp_id: string;
  intended_action: string;
  primary_cta_id: string | null;
  assessment: Teardown | null;
  input_kind: string;
  input_ref: string | null;
  teardown_request: Record<string, unknown> | null;
  decision_rule: DecisionRule | null;
  current_revision_id: string | null;
  attempts: number;
};

async function load(db: SupabaseClient, id: string) {
  const { data: exp, error } = await db.from("experiments").select("*").eq("id", id).single();
  if (error || !exp) throw new Error(`experiment ${id} not found`);
  const { data: snap } = await db.from("page_snapshots").select("*").eq("experiment_id", id).single();
  if (!snap) throw new Error("baseline snapshot missing");
  // After v2's reader: an industry and buyer group from the built-in research,
  // or (older experiments) a row of the ICP table.
  const persona = personaIcp(industryOf(exp.teardown_request) ?? "");
  const { data: icp } = persona ? { data: persona } : exp.icp_id ? await db.from("icps").select("*").eq("id", exp.icp_id).single() : { data: null };
  return { exp: exp as Exp, snap: snap as { html: string; blocks: Block[]; sha256: string; source_note: string }, icp: icp as Icp | null };
}

async function setNext(db: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { error } = await db
    .from("experiments")
    .update({ ...patch, lease_until: null, attempts: 0, error: null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

function teardownInput(exp: Exp, snap: { html: string; blocks: Block[]; source_note: string }, icp: Icp): TeardownInput {
  const url = exp.input_kind === "url" ? exp.input_ref : null;
  const cta = snap.blocks.find((b) => b.id === exp.primary_cta_id);
  return {
    targetUrl: url,
    sourceNote: snap.source_note,
    blocks: snap.blocks,
    primaryCta: cta ? { id: cta.id, text: cta.text, href: cta.href } : null,
    // Experiments with an industry (versions B and C): the teardown and version B
    // are for the business buyer in any industry; the chosen industry is version C's.
    audience: icpForPrompt(industryOf(exp.teardown_request) ? ALL_INDUSTRIES : icp),
    industry: industryOf(exp.teardown_request) ? icp : null,
    destinations: destinationsOf(snap.blocks, exp.primary_cta_id),
    goal: exp.intended_action,
    request: TeardownRequestSchema.parse(exp.teardown_request ?? {}),
    landingForms: summarizeHtml(snap.html, url ?? "landing page", "landing", "landing page HTML"),
    system: buildSystemPrompt(readVoc(exp.teardown_request)),
  };
}

/**
 * Re-runs phase 2 (the rebuilt page) for an experiment whose teardown is done,
 * e.g. after a failed rebuild, or for a teardown made before the rebuild
 * existed. Touches only assessment.rebuild.
 */
export async function rebuildExperiment(db: SupabaseClient, id: string, version: "B" | "C" = "B"): Promise<Teardown["rebuild"]> {
  const { exp, snap, icp } = await load(db, id);
  if (!icp || !exp.assessment) throw new Error("This experiment has no teardown yet");
  const input = teardownInput(exp, snap, icp);
  if (version === "C" && !input.industry) throw new Error("This experiment has no industry for version C");
  const rebuild = await rebuildSafely(input, exp.assessment, version);
  // A new version C gets its page rebuilt too (the old one would be stale).
  if (version === "C" && rebuild.status === "ok") rebuild.page = await versionCPage(exp, snap, icp, rebuild);
  const { data: fresh } = await db.from("experiments").select("assessment").eq("id", id).single();
  const assessment = { ...((fresh?.assessment as Teardown | null) ?? exp.assessment), [version === "B" ? "rebuild" : "rebuild_industry"]: rebuild };
  const { error } = await db.from("experiments").update({ assessment, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
  return rebuild;
}

type RebuildOk = Extract<NonNullable<Teardown["rebuild"]>, { status: "ok" }>;

/** The claims check reports by block; a new section or button gets its own key so its anchor's edits aren't dropped with it. */
function editKey(c: AppliedChange): string {
  return c.op === "add_section" || c.op === "add_cta" ? `${c.block_id}+${c.op}:${(c.after ?? "").slice(0, 40)}` : c.block_id;
}

/** Version C carried into the live page (a preview, never tested). Never throws. */
async function versionCPage(exp: Exp, snap: { html: string; blocks: Block[] }, icp: Icp, rc: RebuildOk): Promise<NonNullable<RebuildOk["page"]>> {
  try {
    const { changes, coverage_gaps } = await generateVariant({
      blocks: snap.blocks,
      icp,
      intendedAction: exp.intended_action,
      primaryCtaId: exp.primary_cta_id,
      hypothesis: rc.hypothesis,
      fix: { problem: "", fix: "" },
      system: buildSystemPrompt(readVoc(exp.teardown_request)),
      destinations: destinationsOf(snap.blocks, exp.primary_cta_id),
      baselineHtml: snap.html,
      versionB: rc,
      label: "C",
    });
    return { changes: withAddedIds(snap.html, changes), created_at: new Date().toISOString(), coverage_gaps: coverage_gaps ?? [] };
  } catch (e) {
    return { error: (e instanceof Error ? e.message : String(e)).slice(0, 300), created_at: new Date().toISOString() };
  }
}

/** Saves version C's page onto the experiment's current teardown (read fresh, so nothing else is overwritten). */
async function saveCPage(db: SupabaseClient, id: string, page: NonNullable<RebuildOk["page"]>) {
  const { data: fresh } = await db.from("experiments").select("assessment").eq("id", id).single();
  const a = fresh?.assessment as Teardown | null;
  if (a?.rebuild_industry?.status !== "ok") return;
  await db.from("experiments").update({ assessment: { ...a, rebuild_industry: { ...a.rebuild_industry, page } } }).eq("id", id);
}

const STEPS: Record<StepName, (db: SupabaseClient, id: string) => Promise<void>> = {
  // Phase 1, the teardown (Pass A, Pass B, scored checklist, synthesis), then phase 2, the rebuilt page.
  async assess(db, id) {
    const { exp, snap, icp } = await load(db, id);
    if (!icp) throw new Error("No ICP chosen");
    // Before anything is written: read the voice-of-customer analysis in full
    // and store its digest, so retries and later steps reuse the same reading.
    const voc = readVoc(exp.teardown_request);
    if (voc && voc.choice !== "none" && !voc.read_at) {
      const prepared = await prepareVoc(voc, icpForPrompt(icp));
      exp.teardown_request = { ...(exp.teardown_request ?? {}), voc: prepared };
      const { error } = await db
        .from("experiments")
        .update({ teardown_request: exp.teardown_request, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw new Error(`saving the voice-of-customer reading failed: ${error.message}`);
    }
    const input = teardownInput(exp, snap, icp);
    const teardown = await runTeardown(input);
    // Phase 2: version B (all industries) and, with an industry chosen, version
    // C. rebuildSafely never throws: a failed rebuild is saved as failed (and can
    // be retried from the results) while the A/B test goes on.
    const [b, c] = await Promise.all([
      rebuildSafely(input, teardown, "B"),
      input.industry ? rebuildSafely(input, teardown, "C") : Promise.resolve(undefined),
    ]);
    teardown.rebuild = b;
    if (c) teardown.rebuild_industry = c;
    // The A/B test tests version B as a whole: its hypothesis is the one tested.
    if (input.industry && b.status === "ok" && b.hypothesis.trim()) teardown.hypothesis = b.hypothesis;
    const cta = snap.blocks.find((b) => b.id === exp.primary_cta_id);
    // With versions B and C, a click on either next step (build an agent, talk
    // to sales) is the conversion, fixed here, before the variant and approval.
    const dest = input.destinations ?? {};
    const both = input.industry && (dest.platform || dest.sales);
    const decision_rule = both
      ? makeDecisionRule({
          metric: "Conversion rate: visitors who take a next step (build an agent or talk to sales) ÷ visitors exposed to the page",
          conversion_event: `click on any button or link to ${[dest.platform && `the platform (${dest.platform.href})`, dest.sales && `sales (${dest.sales.href})`].filter(Boolean).join(" or ")}`,
          conversion_targets: { ...(dest.platform ? { platform: dest.platform.href } : {}), ...(dest.sales ? { sales: dest.sales.href } : {}) },
        })
      : makeDecisionRule({
          metric: `Conversion rate: visitors who ${exp.intended_action.toLowerCase()} ÷ visitors exposed to the page`,
          conversion_event: cta ? `click on [${cta.id}] "${cta.text}"` : exp.intended_action,
        });
    await setNext(db, id, { assessment: teardown, decision_rule, status: "generating", pending_step: "generate" });
  },

  async generate(db, id) {
    const { exp, snap, icp } = await load(db, id);
    if (!icp || !exp.assessment || !exp.decision_rule) throw new Error("Assessment missing");
    // Feedback for a rewrite: the reviewer's "revision requested" note, or,
    // for an automatic rewrite, what the claims check flagged.
    let feedback: string | null = null;
    let previous: AppliedChange[] | null = null;
    let revNo = 1;
    if (exp.current_revision_id) {
      const { data: prev } = await db
        .from("variant_revisions")
        .select("rev_no, changes, claim_check")
        .eq("id", exp.current_revision_id)
        .single();
      previous = (prev?.changes as AppliedChange[]) ?? null;
      revNo = (prev?.rev_no ?? 0) + 1;
      const { data: ap } = await db
        .from("approvals")
        .select("note, decision")
        .eq("revision_id", exp.current_revision_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (ap?.decision === "revision_requested") {
        feedback = `Reviewer: ${ap.note}`;
      } else if (prev?.claim_check?.final === "no") {
        const cc = prev.claim_check as { rules: { hits: Array<{ token: string; kind: string }> }; llm: { unsupported: Array<{ block_id: string; text: string; why: string }> } };
        const items = [
          ...cc.llm.unsupported.map((u) => `[${u.block_id}] "${u.text}": ${u.why}`),
          ...cc.rules.hits.filter((h) => h.kind !== "name").map((h) => `${h.kind}: ${h.token}`),
        ];
        feedback = `Automatic revision: the claims check rejected the previous variant. Remove or rephrase these without adding new claims:\n- ${items.join("\n- ")}`;
      }
    }
    // Experiments with versions B and C: the variant is the full rework, carried
    // from version B (when its rebuild succeeded). Older ones keep the one-idea variant.
    const versionB = industryOf(exp.teardown_request) && exp.assessment.rebuild?.status === "ok" ? exp.assessment.rebuild : null;
    // Version C's page is built alongside (once), and never holds up B.
    const rc = exp.assessment.rebuild_industry;
    const cPageP = versionB && rc?.status === "ok" && !rc.page ? versionCPage(exp, snap, icp, rc) : Promise.resolve(null);
    const generatedP = generateVariant({
      destinations: destinationsOf(snap.blocks, exp.primary_cta_id),
      baselineHtml: snap.html,
      versionB,
      blocks: snap.blocks,
      icp,
      intendedAction: exp.intended_action,
      primaryCtaId: exp.primary_cta_id,
      hypothesis: exp.assessment.hypothesis,
      fix: exp.assessment.chosen_fix,
      feedback,
      previous,
      system: buildSystemPrompt(readVoc(exp.teardown_request)),
    });
    const [generated, cPage] = await Promise.all([generatedP, cPageP]);
    if (cPage) await saveCPage(db, id, cPage);
    const changes = withAddedIds(snap.html, generated.changes);
    const { summary, rejected, coverage_gaps } = generated;
    const variantHtml = applyChanges(snap.html, changes);
    const hash = await contentHash({ baselineSha: snap.sha256, changes, decisionRule: exp.decision_rule });
    const { data: rev, error } = await db
      .from("variant_revisions")
      .insert({
        experiment_id: id,
        rev_no: revNo,
        feedback,
        changes,
        variant_html: variantHtml,
        content_hash: hash,
        projection: { summary, rejected_edits: rejected, coverage_gaps: coverage_gaps ?? [] },
      })
      .select("id")
      .single();
    if (error || !rev) throw new Error(`saving revision failed: ${error?.message}`);
    await setNext(db, id, { current_revision_id: rev.id, status: "verifying", pending_step: "verify" });
  },

  async verify(db, id) {
    const { exp, snap, icp } = await load(db, id);
    if (!icp || !exp.assessment || !exp.current_revision_id) throw new Error("Nothing to verify");
    const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
    if (!rev) throw new Error("revision missing");
    let changes = rev.changes as AppliedChange[];

    // D1: claims preserved? (rules → LLM → Jev)
    const baselineText = snap.blocks.map((b) => b.text).join("\n");
    const checkClaims = (cs: AppliedChange[]) =>
      decideClaimsSupported(
        baselineText,
        cs.filter((c) => c.op !== "move_before" && c.op !== "visual_note" && c.op !== "remove_section").map((c) => ({ block_id: editKey(c), before: c.before, after: liveText(c) }))
      );
    let d1 = await checkClaims(changes);
    // A full rework has many edits: when the claims check rejects some, drop
    // just those (B keeps the current text there) and check again, instead of
    // rewriting the whole version. If every edit is rejected, the automatic
    // rewrite below still runs.
    // Full rework (versions B and C): the writer already repaired claims edit by
    // edit, so only what the hard rules still reject is dropped, and the whole
    // version is never rewritten (that put the current page back). The model
    // judge's view stays on the review for the person approving.
    const rework = !!industryOf(exp.teardown_request) && exp.assessment.rebuild?.status === "ok";
    const offending = new Set([
      ...d1.rules.hits.filter((h) => h.kind !== "name").map((h) => h.block_id),
      ...(rework ? [] : (d1.llm.unsupported ?? []).map((u) => u.block_id)),
    ]);
    let dropped: Array<{ block_id: string; op: string; after: string; reason: string }> = [];
    const hit = (c: AppliedChange) => offending.has(editKey(c));
    if (d1.final === "no" && offending.size && (rework || changes.some((c) => !hit(c)))) {
      dropped = changes.filter(hit).map((c) => ({ block_id: c.block_id, op: c.op, after: liveText(c), reason: "rejected by the claims check" }));
      changes = withAddedIds(snap.html, changes.filter((c) => !hit(c)));
      const variant_html = applyChanges(snap.html, changes);
      const content_hash = await contentHash({ baselineSha: snap.sha256, changes, decisionRule: exp.decision_rule });
      const { error: dropErr } = await db.from("variant_revisions").update({ changes, variant_html, content_hash }).eq("id", rev.id);
      if (dropErr) throw new Error(dropErr.message);
      rev.variant_html = variant_html;
      d1 = await checkClaims(changes);
    }
    await db.from("decision_audits").insert({
      experiment_id: id,
      revision_id: rev.id,
      decision: "D1_claims_supported",
      input: { changes: changes.length },
      rules: d1.rules,
      llm: d1.llm,
      jev: d1.jev,
      final: d1.final,
    });

    // Functional check of both arms.
    const fc = await functionalCheck(db, {
      experimentId: id,
      baselineHtml: snap.html,
      variantHtml: rev.variant_html,
      primaryCtaId: exp.primary_cta_id,
    });

    // Projected improvement: re-score the copy checks (requirements 1-6) on
    // the variant with the same master prompt; Form Design rows carry over.
    const variantBlocks = extractBlocks(rev.variant_html).blocks;
    const rateA = exp.decision_rule?.baseline_rate ?? 0.05;
    // Version C (a proposal, not in the test) is scored the same way, so the
    // simulated month can show A, B and C side by side. Never blocks the test.
    const rc = exp.assessment.rebuild_industry;
    const scoreC = async () => {
      if (!industryOf(exp.teardown_request) || rc?.status !== "ok" || rc.projection) return null;
      try {
        const page = extractBlocks(rebuildToHtml(rc, "Version C", ""));
        const cChecks = await rescoreChecks({ ...teardownInput(exp, { ...snap, blocks: page.blocks, html: page.html }, icp), landingForms: null }, exp.assessment!.checks);
        return projectFromChecklist(exp.assessment!.rollup, rollup(cChecks), rateA);
      } catch {
        return null;
      }
    };
    const [variantChecks, cProjection] = await Promise.all([
      rescoreChecks({ ...teardownInput(exp, { ...snap, blocks: variantBlocks, html: rev.variant_html }, icp), landingForms: null }, exp.assessment.checks),
      scoreC(),
    ]);
    const projection = projectFromChecklist(exp.assessment.rollup, rollup(variantChecks), rateA);
    if (cProjection && rc?.status === "ok") {
      const { data: fresh } = await db.from("experiments").select("assessment").eq("id", id).single();
      const a = (fresh?.assessment as Teardown | null) ?? exp.assessment;
      if (a.rebuild_industry?.status === "ok") {
        await db.from("experiments").update({ assessment: { ...a, rebuild_industry: { ...a.rebuild_industry, projection: cProjection } } }).eq("id", id);
      }
    }

    const { error } = await db
      .from("variant_revisions")
      .update({
        claim_check: d1,
        functional_check: fc,
        projection: { ...(rev.projection ?? {}), ...projection, variant_checks: variantChecks, ...(dropped.length ? { dropped_edits: dropped } : {}) },
      })
      .eq("id", rev.id);
    if (error) throw new Error(error.message);

    // Claims check said a hard "no": rewrite automatically (up to twice) with
    // the judge's reasons before taking a human's time. A human still approves
    // whatever comes out; "needs_human" goes straight to the reviewer.
    const { data: autos } = await db
      .from("variant_revisions")
      .select("id, feedback")
      .eq("experiment_id", id);
    const autoCount = (autos ?? []).filter((r) => String(r.feedback ?? "").startsWith("Automatic revision")).length;
    if (d1.final === "no" && !rework && autoCount < MAX_AUTO_REVISIONS) {
      await setNext(db, id, { status: "generating", pending_step: "generate" });
      return;
    }
    await setNext(db, id, { status: "awaiting_approval", pending_step: null });
  },

  async findings(db, id) {
    const report = await loadReport(db, id);
    const { data } = await jsonCall({
      schema: FindingsSchema,
      system:
        "You write the findings section of an A/B test report. Use ONLY the numbers given; never compute or invent new ones. Keep three kinds of evidence strictly apart and name them: REAL (actual visitors), SIMULATED (labelled synthetic data, which demonstrates the analysis but is NOT evidence about the page), and PROJECTION (a model-based estimate, NOT evidence). Do not call an inconclusive result a win. Rollout still requires human approval.",
      user: `Hypothesis: ${report.experiment.assessment?.hypothesis}
Decision rule: ${JSON.stringify(report.experiment.decision_rule)}

ANALYSES (computed by code):
${JSON.stringify(
  report.analyses.map((a) => ({
    data: a.label,
    A: `${a.analysis.A.conversions}/${a.analysis.A.exposures}`,
    B: `${a.analysis.B.conversions}/${a.analysis.B.exposures}`,
    diff: a.analysis.diff,
    ci95: a.analysis.ci95,
    p_b_better: a.analysis.p_b_better,
    verdict: a.analysis.verdict,
  })),
  null,
  1
)}

PROJECTION (estimate): ${JSON.stringify(report.projection ? { relative_lift: report.projection.relative_lift, rubric: [report.projection.baseline_weighted, report.projection.variant_weighted] } : null)}

Fill in every field of this JSON object (all six keys are required; each value is plain text):
{
  "headline": "one sentence: what the REAL data says about the hypothesis",
  "real_evidence": "2-3 sentences on REAL visitors only, with their numbers and verdict",
  "simulated": "2-3 sentences on the SYNTHETIC scenarios, saying they demonstrate the analysis and are not evidence",
  "projection": "1-2 sentences on the PROJECTION, saying it is a model estimate, not evidence",
  "recommendation": "what to do next; rollout needs human approval",
  "caveats": ["short caveat", "short caveat"]
}`,
      temperature: 0.2,
    });
    // D3 audit: does the narrative claim no more than the stats show?
    const jev = await jevDecide(
      {
        name: "report_faithful",
        instructions:
          "Answer yes only if the REPORT TEXT makes no claim stronger than the COMPUTED RESULTS support: it must not call an 'inconclusive' or 'insufficient_data' verdict a win, must not present simulated or projected numbers as real evidence, and must not state numbers that differ from the computed results.",
      },
      `COMPUTED RESULTS:\n${JSON.stringify(report.analyses)}\nPROJECTION (estimate): ${JSON.stringify(report.projection?.relative_lift ?? null)}\n\nREPORT TEXT:\n${JSON.stringify(data)}`
    );
    const final = jev.error ? "needs_human" : jev.p_yes >= 0.8 ? "yes" : jev.p_yes <= 0.2 ? "no" : "needs_human";
    await db.from("decision_audits").insert({
      experiment_id: id,
      revision_id: report.experiment.current_revision_id,
      decision: "D3_report_faithful",
      input: { analyses: report.analyses.length },
      rules: null,
      llm: data,
      jev,
      final,
    });
    await setNext(db, id, { findings: { ...data, audit: { final, jev } }, pending_step: null });
  },
};

/** Claims and runs one pending step. Returns true if more work is pending. */
export async function advanceOnce(id: string): Promise<boolean> {
  const db = createServiceSupabase();
  const { data: step, error } = await db.rpc("claim_step", { p_experiment_id: id, p_lease_seconds: LEASE_SECONDS });
  if (error) throw new Error(`claim failed: ${error.message}`);
  if (!step) return false;
  try {
    await STEPS[step as StepName](db, id);
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).replace(/sk-[\w-]{10,}/g, "<key>");
    const { data: exp } = await db.from("experiments").select("attempts").eq("id", id).single();
    const giveUp = (exp?.attempts ?? MAX_ATTEMPTS) >= MAX_ATTEMPTS;
    // Findings run after the test: if they fail, the experiment itself is
    // still fine, so only record the error (the person can retry).
    const fatal = step !== "findings";
    await db
      .from("experiments")
      .update(
        giveUp
          ? { ...(fatal ? { status: "failed" } : {}), pending_step: null, lease_until: null, error: `${step}: ${msg}` }
          : { lease_until: null, error: `${step} (attempt ${exp?.attempts}): ${msg}` }
      )
      .eq("id", id);
    return !giveUp;
  }
  const { data: after } = await db.from("experiments").select("pending_step").eq("id", id).single();
  return !!after?.pending_step;
}
