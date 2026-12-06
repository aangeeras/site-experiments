import { z } from "zod";

// Structured outputs for every LLM step. Validated at the boundary (see
// jsonCall in lib/llm.ts), same pattern as Leadiq-C's agent-schema.ts.

const score = z.coerce.number().min(0).max(10);

/** Text capped at `max` words. Longer model output is trimmed (with "…")
 *  rather than rejected, so verbosity never costs a slow retry. If the cut
 *  falls after a sentence end, it stops there instead. */
export function clampWords(s: string, max: number): string {
  const w = s.trim().split(/\s+/);
  if (w.length <= max) return s.trim();
  const cut = w.slice(0, max).join(" ");
  const sentence = cut.match(/^(.*[.!?])\s/);
  return sentence && sentence[1].split(/\s+/).length >= Math.ceil(max / 2) ? sentence[1] : `${cut.replace(/[,;:–-]+$/, "")}…`;
}
const words = (max: number) => z.string().transform((s) => clampWords(s, max));

/** Screenshot → blocks (vision). */
export const ImageExtractionSchema = z.object({
  page_title: z.string(),
  blocks: z
    .array(
      z.object({
        kind: z.enum(["heading", "paragraph", "cta", "list_item", "quote"]),
        text: z.string().min(1),
        level: z.coerce.number().int().min(1).max(4).optional(),
      })
    )
    .min(1),
  notes: z.string().optional(),
});

/** Page facts found at capture time, used to offer choices to the user. */
export type Detected = {
  ctas: Array<{ id: string; text: string; href?: string }>;
  page_title: string;
  block_count: number;
};

export const SCORE_DIMENSIONS = [
  "value_prop_clarity",
  "icp_relevance",
  "proof",
  "cta",
  "structure",
] as const;

export const ScorecardSchema = z.object({
  scores: z.object({
    value_prop_clarity: score,
    icp_relevance: score,
    proof: score,
    cta: score,
    structure: score,
  }),
  overall: score,
  evidence: z
    .array(
      z.object({
        dimension: z.enum(SCORE_DIMENSIONS),
        block_ids: z.array(z.string()).default([]),
        note: z.string(),
      })
    )
    .default([]),
});
export type Scorecard = z.infer<typeof ScorecardSchema>;

export const AssessmentSchema = ScorecardSchema.extend({
  summary: z.string(),
  improvements: z
    .array(
      z.object({
        id: z.string(),
        area: z.enum(["value_prop", "proof", "cta", "structure", "icp_fit"]),
        title: words(8),
        detail: words(25),
        block_ids: z.array(z.string()).default([]),
        expected_effect: words(12),
        priority: z.coerce.number().int().min(1).max(5),
      })
    )
    .min(1)
    .max(8),
  chosen_gap: z.object({
    improvement_id: z.string(),
    why: z.string(),
  }),
  hypothesis: z.string(),
  evidence_note: z.string(),
});
export type Assessment = z.infer<typeof AssessmentSchema>;

export const ClaimsInventorySchema = z.object({
  claims: z
    .array(
      z.object({
        text: z.string(),
        block_id: z.string().optional(),
        type: z.enum(["metric", "customer", "certification", "feature", "comparison", "other"]),
      })
    )
    .default([]),
});
export type ClaimsInventory = z.infer<typeof ClaimsInventorySchema>;

// Models name these fields inconsistently (gpt-oss often writes "new_text" or
// "op":"replace"); normalise before validating instead of failing the step.
const OP_ALIASES: Record<string, string> = {
  rewrite: "rewrite", replace: "rewrite", edit: "rewrite", update: "rewrite", text: "rewrite",
  cta: "cta", cta_label: "cta", relabel: "cta", rename: "cta",
  move_before: "move_before", move: "move_before", reorder: "move_before", move_above: "move_before",
  add_cta: "add_cta", add_button: "add_cta", new_cta: "add_cta", insert_cta: "add_cta", add: "add_cta",
  visual_note: "visual_note", image: "visual_note", visual: "visual_note", image_note: "visual_note", placeholder: "visual_note",
  remove_section: "remove_section", cut_section: "remove_section", delete_section: "remove_section", hide_section: "remove_section", cut: "remove_section",
  add_section: "add_section", new_section: "add_section", insert_section: "add_section",
};
const DEST = (v: unknown): "platform" | "sales" | undefined => {
  const s = String(v ?? "").toLowerCase();
  if (!s) return undefined;
  return /sales|talk|contact|demo/.test(s) ? "sales" : /platform|build|agent|start/.test(s) ? "platform" : undefined;
};
export const ChangeSchema = z.preprocess(
  (raw) => {
    if (!raw || typeof raw !== "object") return raw;
    const r = raw as Record<string, unknown>;
    const pick = (...keys: string[]) => keys.map((k) => r[k]).find((v) => typeof v === "string" && v.trim() !== "");
    const op = String(r.op ?? r.operation ?? r.type ?? r.action ?? "").toLowerCase().trim();
    return {
      block_id: String(r.block_id ?? r.id ?? r.block ?? "").replace(/^\[|\]$/g, ""),
      op: OP_ALIASES[op] ?? op,
      after: pick("after", "new_text", "replacement", "new_copy", "text", "new", "to", "copy", "value", "label", "new_label"),
      target_block_id: (pick("target_block_id", "target", "before_block_id", "before", "move_before") as string | undefined)?.replace(/^\[|\]$/g, ""),
      rationale: pick("rationale", "reason", "why", "explanation") ?? "",
      destination: DEST(r.destination ?? r.dest ?? r.goes_to ?? r.kind),
      pending_after: pick("pending_after", "with_claim", "after_with_claim", "pending"),
      pending_claim: pick("pending_claim", "claim", "claim_to_confirm"),
      body: pick("body", "paragraph", "body_text"),
      bullets: Array.isArray(r.bullets) ? (r.bullets as unknown[]).map((x) => String(x)).filter((x) => x.trim()).slice(0, 6) : undefined,
    };
  },
  z.object({
    block_id: z.string().min(1),
    op: z.enum(["rewrite", "move_before", "cta", "add_cta", "visual_note", "remove_section", "add_section"]), // visual_note: a sample box for a new image, reviewers only
    after: z.string().optional(), // new text (rewrite / cta / add_cta); always the safe, supported version
    target_block_id: z.string().optional(), // for move_before
    rationale: z.string(),
    destination: z.enum(["platform", "sales"]).optional(), // for add_cta
    pending_after: z.string().optional(), // the same text with a pending claim, used only if a reviewer confirms it
    pending_claim: z.string().optional(), // that claim, named
    use_pending: z.boolean().optional(), // set by the reviewer (Confirm), never by the model
    body: z.string().optional(), // add_section: a short paragraph
    bullets: z.array(z.string()).optional(), // add_section: up to six bullets
  })
);
export type Change = z.infer<typeof ChangeSchema>;

export const VariantSchema = z.object({
  changes: z.array(ChangeSchema).min(1).max(80),
  summary: z.string(),
});

export const ClaimJudgeSchema = z.object({
  supported: z.boolean(),
  unsupported: z
    .array(z.object({ block_id: z.string(), text: z.string(), why: z.string() }))
    .default([]),
});

const prose = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v.join(" ") : v));

export const FindingsSchema = z.object({
  headline: prose,
  real_evidence: prose.default("No real-traffic summary was produced."),
  simulated: prose.default("No synthetic-data summary was produced."),
  projection: prose.default("No projection summary was produced."),
  recommendation: prose,
  caveats: z.array(z.string()).default([]),
});
export type Findings = z.infer<typeof FindingsSchema>;
