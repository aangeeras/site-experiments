import "server-only";
import { jsonCall, type LlmUsage } from "@/lib/llm";
import { blocksForPrompt, type Block } from "./blocks";
import { icpForPrompt, type Icp } from "./assess";
import { VariantSchema } from "./schemas";
import { z } from "zod";
import { checkClaimRules } from "./claim-rules";
import { validateChanges, type AppliedChange } from "./variant";
import { destinationsForPrompt, type Destinations } from "./destinations";
import type { Rebuild } from "./teardown/schemas";

type RebuildOk = Extract<Rebuild, { status: "ok" }>;

/** A rebuilt version, as the writer needs it: hypothesis, CTA plan, section copy and the claims still to confirm. */
function versionForPrompt(b: RebuildOk, label: "B" | "C"): string {
  const cta = b.cta_plan;
  return `VERSION ${label} (${label === "B" ? "all industries" : `one industry: ${b.industry?.name ?? ""}`}), the rebuilt page to carry into the live page:
Audience: ${b.audience || "business buyers in any industry"}
Hypothesis (the one this test tests): ${b.hypothesis}
Calls to action: ${cta ? `lead with ${cta.lead}; platform button "${cta.platform_label}"; sales button "${cta.sales_label}"; placement: ${cta.placement}` : "(no plan given: keep the page's main button, add a sales button where it serves the hypothesis)"}
Hero: ${b.hero.headline}${b.hero.subhead ? ` / ${b.hero.subhead}` : ""}
Sections, in order:
${b.sections.map((s, i) => `${i + 1}. ${s.name}\n${s.copy}`).join("\n\n")}
Claims in version B that are not yet confirmed (pending: give a safe "after" and the claim in "pending_after"):
${[...b.open_flags, ...b.auto_flags].map((f) => `- ${f}`).join("\n") || "- none"}`;
}

export async function generateVariant(opts: {
  blocks: Block[];
  icp: Icp;
  intendedAction: string;
  primaryCtaId: string | null;
  hypothesis: string;
  fix: { problem: string; fix: string; draft_copy?: string };
  feedback?: string | null;
  previous?: AppliedChange[] | null;
  /** The agent's system prompt for this run (buildSystemPrompt). */
  system: string;
  /** The page's two next steps; added buttons may only lead here. */
  destinations?: Destinations;
  /** Version B's rebuild: when given, the variant carries it into every section (the full rework). */
  versionB?: RebuildOk | null;
  /** Which version is carried: B (the tested variant) or C (a page previewed only). Default B. */
  label?: "B" | "C";
}): Promise<{ changes: AppliedChange[]; summary: string; rejected: unknown[]; usage: LlmUsage }> {
  if (opts.versionB) return reworkVariant({ ...opts, versionB: opts.versionB });

  const { data, usage } = await jsonCall({
    schema: VariantSchema,
    // The variant writer's rules live in <ab_variant_mode> of the agent's system prompt.
    system: opts.system,
    user: `task: ab_variant
Follow <ab_variant_mode> exactly.

${icpForPrompt(opts.icp)}
Intended action: ${opts.intendedAction}${opts.primaryCtaId ? ` (primary CTA block [${opts.primaryCtaId}])` : ""}

Hypothesis to test: ${opts.hypothesis}
Priority fix #1 from the teardown: ${opts.fix.problem} → ${opts.fix.fix}${opts.fix.draft_copy ? `\nDraft copy suggested by the teardown (adapt it to existing blocks; drop any [placeholder] you cannot fill from the page): ${opts.fix.draft_copy}` : ""}
This variant must be expressible as edits to the existing blocks below. If the fix needs new sections or new facts, implement the closest copy/order change that tests the same hypothesis.
${opts.feedback ? `\nFEEDBACK ON THE PREVIOUS VARIANT (must be addressed):\n${opts.feedback}\nPrevious edits: ${JSON.stringify((opts.previous ?? []).map((c) => ({ block_id: c.block_id, op: c.op, after: c.after })))}\n` : ""}
PAGE BLOCKS:
${blocksForPrompt(opts.blocks)}

Return JSON with 1-8 edits. Every "rewrite" and "cta" edit MUST include the full new text in "after". Example:
{"changes":[{"block_id":"b12","op":"rewrite","after":"The full replacement sentence goes here.","rationale":"why"},{"block_id":"b7","op":"cta","after":"New button label","rationale":"why"},{"block_id":"b40","op":"move_before","target_block_id":"b15","rationale":"why"}],"summary":"one sentence"}`,
    temperature: 0.4,
  });

  const { ok, rejected } = validateChanges(data.changes, opts.blocks, opts.destinations);
  if (ok.length === 0) {
    throw new Error(`The model proposed no applicable edits (${rejected.map((r) => r.reason).join("; ")})`);
  }
  return { changes: ok, summary: data.summary, rejected, usage };
}

const RepairSchema = z.object({
  repairs: z.array(z.object({ block_id: z.string(), op: z.string().optional(), after: z.string() })).default([]),
});

/** Claims in an edit's live text that the current page doesn't have (numbers, certifications, superlatives). */
function unsupported(baselineText: string, c: AppliedChange): string[] {
  if (!(c.op === "rewrite" || c.op === "cta" || c.op === "add_cta")) return [];
  const { hits } = checkClaimRules(baselineText, [{ block_id: c.block_id, before: c.before, after: c.after ?? "" }]);
  return [...new Set(hits.filter((h) => h.kind !== "name").map((h) => h.token))];
}

/**
 * The writer sometimes puts a claim straight into the live text instead of
 * "pending_after". Rather than letting the claims check reject the edit (and
 * the whole version fall back to the current page), ask once for a safe
 * version of just those blocks: the safe text goes live, the original becomes
 * "Subject to approval". If no safe version comes back, the block keeps its
 * current text live and the claim stays pending; an added button is dropped.
 */
export async function repairClaims(changes: AppliedChange[], blocks: Block[], system: string): Promise<AppliedChange[]> {
  const baselineText = blocks.map((b) => b.text).join("\n");
  const flagged = changes.map((c, i) => ({ c, i, claims: unsupported(baselineText, c) })).filter((x) => x.claims.length);
  if (!flagged.length) return changes;
  let repairs: z.infer<typeof RepairSchema>["repairs"] = [];
  try {
    const { data } = await jsonCall({
      schema: RepairSchema,
      system,
      user: `task: ab_variant (repair)
These edits put claims into the live text that the current page doesn't support. For each one, write a safe version: keep the new message, tone and length, but without the flagged claims and without any other number, certification, superlative or customer name the current page doesn't have. Do not go back to the page's original text unless nothing else is honest.

${flagged.map(({ c, claims }) => `[${c.block_id}] ${c.op}: "${c.after}"\n  flagged: ${claims.join(", ")}`).join("\n")}

JSON: {"repairs":[{"block_id":"b5","op":"rewrite","after":"safe text"}]}`,
      temperature: 0.2,
      maxTokens: 4000,
    });
    repairs = data.repairs;
  } catch {
    repairs = [];
  }
  const out: Array<AppliedChange | null> = [...changes];
  for (const { c, i, claims } of flagged) {
    const r = repairs.find((x) => x.block_id === c.block_id && (!x.op || x.op === c.op))?.after?.replace(/\s*\[NEEDS [^\]]*\]/gi, "").trim();
    const pending = { pending_after: c.pending_after ?? c.after, pending_claim: c.pending_claim ?? claims.join(", ") };
    const safe = r && !unsupported(baselineText, { ...c, after: r }).length && r.toLowerCase() !== c.before.trim().toLowerCase() ? r : null;
    if (safe) out[i] = { ...c, ...pending, after: safe };
    else if (c.op === "add_cta") out[i] = null;
    else out[i] = { ...c, ...pending, after: c.before };
  }
  return out.filter((c): c is AppliedChange => c !== null);
}

/** The full rework: version B carried into the live page, section by section (see <ab_variant_mode>). */
async function reworkVariant(opts: Parameters<typeof generateVariant>[0] & { versionB: RebuildOk }): Promise<{ changes: AppliedChange[]; summary: string; rejected: unknown[]; usage: LlmUsage }> {
  const { data, usage } = await jsonCall({
    schema: VariantSchema,
    system: opts.system,
    user: `task: ab_variant${opts.label === "C" ? " (C preview)" : ""}
Follow <ab_variant_mode> exactly: carry version ${opts.label ?? "B"} into this page, section by section, rewriting every section that version ${opts.label ?? "B"} changes (the hero is only the start). Expect many edits, typically 15-40. Keep the page's images; where a section needs a different image, add a "visual_note" describing the sample image.

${icpForPrompt(opts.icp)}
Main button today: ${opts.intendedAction}${opts.primaryCtaId ? ` (block [${opts.primaryCtaId}])` : ""}

${destinationsForPrompt(opts.destinations ?? {})}

${versionForPrompt(opts.versionB, opts.label ?? "B")}
${opts.feedback ? `\nFEEDBACK ON THE PREVIOUS VARIANT (must be addressed):\n${opts.feedback}\nPrevious edits: ${JSON.stringify((opts.previous ?? []).map((c) => ({ block_id: c.block_id, op: c.op, after: c.after })))}\n` : ""}
PAGE BLOCKS (the live page; edit these, in their places):
${blocksForPrompt(opts.blocks, 400)}

Return JSON. Every "rewrite", "cta" and "add_cta" edit MUST include the full new text in "after" (supported claims only), as plain text with no markdown. For a pending claim, also give "pending_after" and "pending_claim". A "visual_note" gives, in "after", a one-line description of the sample image, placed after the block it belongs to. Example:
{"changes":[{"block_id":"b5","op":"rewrite","after":"Call every lead while they still care, in their own language","rationale":"Hero: N01, N05"},{"block_id":"b7","op":"cta","after":"Build your lead-qualification agent","rationale":"platform CTA"},{"block_id":"b7","op":"add_cta","destination":"sales","after":"Talk to sales","rationale":"decision-makers want a conversation first"},{"block_id":"b14","op":"rewrite","after":"Your agent calls every new enquiry within minutes.","pending_after":"Your agent calls every new enquiry in under 60 seconds.","pending_claim":"calls within 60 seconds","rationale":"N01"},{"block_id":"b40","op":"move_before","target_block_id":"b15","rationale":"proof before features"},{"block_id":"b22","op":"visual_note","after":"Call transcript in Hinglish, with the qualified fields highlighted","rationale":"show the language claim"}],"summary":"one sentence"}`,
    temperature: 0.3,
    maxTokens: 14_000,
  });
  const { ok, rejected } = validateChanges(data.changes, opts.blocks, opts.destinations);
  if (ok.length === 0) {
    throw new Error(`The model proposed no applicable edits (${rejected.map((r) => r.reason).join("; ")})`);
  }
  return { changes: await repairClaims(ok, opts.blocks, opts.system), summary: data.summary, rejected, usage };
}
