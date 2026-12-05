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
  messaging_flow: z.object({
    uvp: text,
    motivation: list,
    value: list,
    anxiety: list,
    cta: text,
  }),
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
    .min(3),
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
};
