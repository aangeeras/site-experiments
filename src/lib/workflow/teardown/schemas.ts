import { z } from "zod";
import type { Pillar } from "./checklist";

// Model outputs for each pass. Tolerant on shape (free open models drift),
// strict on meaning: scores must be 0/1/2 or N/A with a reason.

const text = z.union([z.string(), z.array(z.string()), z.null()]).transform((v) => (Array.isArray(v) ? v.join(" ") : v ?? ""));
const list = z.union([z.array(z.string()), z.string(), z.null()]).transform((v) =>
  Array.isArray(v) ? v : v ? v.split(/\n|;\s*/).map((s) => s.replace(/^[-•*]\s*/, "").trim()).filter(Boolean) : []
);

export const PassASchema = z.object({
  buyer_hypothesis: z
    .object({
      source: z.string().default("hypothesis"),
      motivation: text,
      value: text,
      anxiety: text,
    })
    .partial()
    .default({}),
  rows: z
    .array(
      z.object({
        element: text,
        sub_type: text.default(""),
        buyer_needs: text,
        page_says: text,
        gap: text,
      })
    )
    .min(5),
});
export type PassA = z.infer<typeof PassASchema>;

const status = z
  .string()
  .transform((s) => s.toLowerCase().trim())
  .pipe(z.enum(["present", "partial", "missing"]).catch("partial"));

export const PassBSchema = z.object({
  sections_in_order: list.default([]),
  rows: z
    .array(
      z.object({
        slot: text,
        status,
        section: text.default(""),
        proof: text.default(""),
        issue: text.default(""),
      })
    )
    .min(4),
  ordering_note: text.default(""),
});
export type PassB = z.infer<typeof PassBSchema>;

const score = z.union([z.number(), z.string(), z.null()]).transform((v): 0 | 1 | 2 | null => {
  if (v === null) return null;
  const s = String(v).trim().toLowerCase();
  if (s.startsWith("n/a") || s === "na" || s === "n.a.") return null;
  const n = Number(s.match(/^\d/)?.[0]);
  return n === 0 || n === 1 || n === 2 ? n : null;
});

export const PassCSchema = z.object({
  checks: z
    .array(
      z.object({
        id: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
        score,
        na_reason: text.default(""),
        details: text.default(""),
        solution: text.default(""),
        // only for user-added checks
        item: text.optional(),
        pillar: z.string().optional(),
        requirement: z.union([z.number(), z.string()]).optional(),
      })
    )
    .min(1),
});
export type PassC = z.infer<typeof PassCSchema>;

export const SynthesisSchema = z.object({
  snapshot: text,
  assumptions: list.default([]),
  // Written by teardowns before the rebuild existed; the rebuild replaces them.
  // Optional so both old and new teardowns load.
  messaging_flow: z
    .object({
      uvp: text,
      motivation: list,
      value: list,
      anxiety: list,
      cta: text,
    })
    .optional(),
  outline: z
    .array(
      z.object({
        slot: text,
        headline: text,
        content: text,
        proof: text.default(""),
        reuse: text.default(""),
      })
    )
    .default([]),
  top_fixes: z
    .array(
      z.object({
        rank: z.coerce.number().int().min(1).max(10).catch(1),
        problem: text,
        fix: text,
        draft_copy: text.default(""),
        checks: list.default([]),
        pillar: text.default(""),
      })
    )
    .min(1)
    .max(5),
  hypothesis: text,
});
export type Synthesis = z.infer<typeof SynthesisSchema>;

export type CheckResult = {
  id: string;
  requirement: number;
  requirement_name: string;
  pages: string;
  pillar: Pillar;
  item: string;
  score: 0 | 1 | 2 | null; // null = N/A
  na_reason: string;
  details: string;
  solution: string;
  user_added?: boolean;
};

export type Rollup = {
  overall: Tally;
  by_requirement: Array<{ requirement: number; name: string } & Tally>;
  by_pillar: Array<{ pillar: Pillar } & Tally>;
  weakest_pillar: Pillar | null;
};
export type Tally = { earned: number; possible: number; pct: number | null; scored: number; na: number };

export type PageReviewed = { url: string; role: string; note: string };

export type Teardown = {
  version: 1;
  target_url: string | null;
  request: Record<string, unknown>;
  pages_reviewed: PageReviewed[];
  capture_limits: string[];
  pass_a: PassA;
  pass_b: PassB;
  checks: CheckResult[];
  rollup: Rollup;
  synthesis: Synthesis;
  // what the A/B variant implements
  hypothesis: string;
  chosen_fix: Synthesis["top_fixes"][number];
  models: string[];
  /** Phase 2, version B (all industries; the A/B test is built from it). Absent on teardowns made before the rebuild existed. */
  rebuild?: Rebuild;
  /** Phase 2, version C (one industry; previewed, not tested). Absent before versions B and C existed. */
  rebuild_industry?: Rebuild;
};

// ---- Phase 2: the rebuilt page (one call after the teardown) ----

/** Section copy as one block of text; models sometimes return {headline, body, bullets…}. */
const copyText = z
  .union([z.string(), z.array(z.string()), z.record(z.string(), z.unknown()), z.null()])
  .transform((v) => {
    if (v === null) return "";
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.join("\n");
    return Object.entries(v)
      .map(([k, x]) => `${k.charAt(0).toUpperCase()}${k.slice(1).replace(/_/g, " ")}: ${Array.isArray(x) ? x.map((i) => `\n- ${String(i)}`).join("") : String(x ?? "")}`)
      .join("\n");
  });
const score50 = z.coerce.number().min(0).max(50).catch(0);

const ctaLead = z
  .string()
  .transform((s) => (/sales|talk|demo|contact/i.test(s) ? "sales" : "platform"))
  .catch("platform");

const decision = z
  .string()
  .transform((s) => s.toLowerCase().trim())
  .pipe(z.enum(["keep", "rewrite", "repurpose", "cut"]).catch("rewrite"));
const sectionRef = z.union([z.string(), z.number()]).transform((v) => {
  const m = String(v).match(/S?\s*(\d+)/i);
  return m ? `S${m[1]}` : String(v);
});

export const RebuildSchema = z.object({
  summary: text,
  // Who this version is for, its one testable hypothesis, and its calls to action.
  audience: text.default(""),
  hypothesis: text.default(""),
  cta_plan: z
    .object({
      lead: ctaLead,
      platform_label: text.default(""),
      sales_label: text.default(""),
      placement: text.default(""),
    })
    .optional(),
  // <page_plan>: a decision for every main section of the current page, and the sections to add.
  page_plan: z
    .array(
      z.object({
        section: sectionRef,
        job_today: text.default(""),
        decision,
        new_job: text.default(""),
        position: z.union([z.number(), z.string()]).transform((v) => String(v)).default(""),
        note: text.default(""),
      })
    )
    .default([]),
  additions: z
    .array(z.object({ slot: text, layout_from: z.union([sectionRef, z.null()]).default(null), after: z.union([sectionRef, z.null()]).default(null) }))
    .default([]),
  sections: z.array(z.object({ name: text, copy: copyText, notes: text.default("") })).min(3),
  hero: z.object({ headline: text, subhead: text.default(""), score: score50 }),
  hero_alternatives: z.array(z.object({ headline: text, subhead: text.default(""), score: score50, hypothesis: text.default("") })).default([]),
  after_click: text.default(""),
  open_flags: list.default([]),
});
export type RebuildOutput = z.infer<typeof RebuildSchema>;

export type Rebuild =
  | (RebuildOutput & {
      status: "ok";
      /** Which version: B (all industries, tested) or C (one industry, a proposal). Absent on older rebuilds (= B). */
      version?: "B" | "C";
      industry?: { id: string; name: string };
      /** Numbers, certifications and superlatives in the copy that are not on the current page and that the model did not flag itself. */
      auto_flags: string[];
      models: string[];
      created_at: string;
      /** Version C only: its copy scored with the same checklist as B (a projection, not evidence). */
      projection?: import("../projection").Projection;
      /** Version C only: its copy carried into the live page (edits applied on demand for the preview), or why that failed. */
      page?: { changes: import("../variant").AppliedChange[]; created_at: string; coverage_gaps?: string[] } | { error: string; created_at: string };
    })
  | { status: "failed"; error: string; created_at: string; version?: "B" | "C"; industry?: { id: string; name: string } };
