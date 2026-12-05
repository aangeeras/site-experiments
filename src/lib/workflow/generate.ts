import "server-only";
import { jsonCall, type LlmUsage } from "@/lib/llm";
import { blocksForPrompt, type Block } from "./blocks";
import { icpForPrompt, type Icp } from "./assess";
import { VariantSchema } from "./schemas";
import { validateChanges, type AppliedChange } from "./variant";

export async function generateVariant(opts: {
  blocks: Block[];
  icp: Icp;
  intendedAction: string;
  primaryCtaId: string | null;
  hypothesis: string;
  fix: { problem: string; fix: string; draft_copy?: string };
  feedback?: string | null;
  previous?: AppliedChange[] | null;
  /** Voice-of-customer block for the system prompt (empty when skipped). */
  vocSystem?: string;
}): Promise<{ changes: AppliedChange[]; summary: string; rejected: unknown[]; usage: LlmUsage }> {

  const { data, usage } = await jsonCall({
    schema: VariantSchema,
    system: `You write one A/B test variant of a web page for a specific ICP. You may ONLY:
- "rewrite": replace the text of an existing block (keep roughly similar length unless the hypothesis needs shorter copy),
- "cta": replace the label of an existing CTA block (its link destination never changes),
- "move_before": move a block (with its section) before another block to change content hierarchy.
Hard rules: preserve every supported product claim; never add numbers, customer names, certifications, guarantees, rankings or capabilities that are not already on the page; never strengthen a claim or drop qualifiers like "up to". Do not add speed, time-frame or outcome promises ("fast", "in minutes", "this quarter", "look credible") unless the page already makes them.
The ICP's pains and goals describe the READER. Use them to choose which existing claims to lead with and how to address the reader, never as new promises about what the product does. Test ONE hypothesis: every edit must serve it.${opts.vocSystem ? "\nUse the voice-of-customer analysis below for the reader's words, priorities and objections; it never licenses a new product claim." : ""}${opts.vocSystem ?? ""}`,
    user: `${icpForPrompt(opts.icp)}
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

  const { ok, rejected } = validateChanges(data.changes, opts.blocks);
  if (ok.length === 0) {
    throw new Error(`The model proposed no applicable edits (${rejected.map((r) => r.reason).join("; ")})`);
  }
  return { changes: ok, summary: data.summary, rejected, usage };
}
