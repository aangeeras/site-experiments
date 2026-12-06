import { cleanCopy } from "./copy-clean";
// D1 rules layer: "does the variant introduce any checkable claim the baseline
// doesn't support?" Pure functions, no I/O, so they run anywhere and are unit
// tested. Rules can only say NO (hard fail) or "no rule fired"; they never
// approve a paraphrase on their own: that's the LLM/Jev layer's job.

export type RuleHit = { block_id: string; token: string; kind: string };

const CERTS =
  /\b(SOC\s?2(?:\s+Type\s+(?:I{1,2}|1|2))?|ISO\s?\d{4,5}(?::\d{4})?|HIPAA|GDPR|PCI(?:[\s-]DSS)?|FedRAMP|CCPA|HITRUST)\b/gi;
const NUMBERS =
  /(?:[$€£₹]\s?\d[\d,.]*\s?(?:[kmb]|million|billion)?|\d[\d,.]*\s?(?:%|x|×|\+|k|m|million|billion|hours?|days?|minutes?|mins?|weeks?|seconds?|customers?|teams?|users?|companies|countries)?)/gi;
const SUPERLATIVES =
  /\b(#\s?1|number one|no\.?\s?1|best|leading|fastest|cheapest|only|first|most (?:trusted|popular|secure|loved)|world[- ]class|guaranteed?|award[- ]winning)\b/gi;
const HEDGES = /\b(up to|as much as|as many as|nearly|almost|around|approximately|about|over|more than|less than|under)\b/gi;

function norm(s: string): string {
  return s.toLowerCase().replace(/[\s,]+/g, " ").replace(/×/g, "x").trim();
}

function tokens(re: RegExp, text: string): string[] {
  return [...text.matchAll(re)].map((m) => norm(m[0])).filter((t) => t && t !== "+" && t !== "%");
}

/** Proper-noun-ish phrases (Customer names etc.): Capitalized words not at a
 *  sentence start. Deliberately conservative to avoid flagging normal copy. */
function properNouns(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![.!?:]\s|^)\b([A-Z][a-zA-Z0-9&]+(?:\s+[A-Z][a-zA-Z0-9&]+)*)/g)) {
    const t = m[1];
    if (t.length < 3) continue;
    out.push(norm(t));
  }
  return out;
}

export function claimTokens(text: string) {
  return {
    certs: tokens(CERTS, text),
    numbers: tokens(NUMBERS, text).filter((t) => /\d/.test(t)),
    superlatives: tokens(SUPERLATIVES, text),
    hedges: tokens(HEDGES, text),
    proper: properNouns(text),
  };
}

/**
 * Compares each changed block's new text with the WHOLE baseline page text
 * (moving a claim between blocks is fine; inventing one is not).
 *
 * Fires on:
 *  - a certification, number/metric, or superlative absent from the baseline
 *  - a hedge removed from a block whose number is kept ("up to 3x" → "3x")
 *  - a capitalized name absent from the baseline (likely a new customer/logo)
 */
export function checkClaimRules(
  baselineText: string,
  changes: Array<{ block_id: string; before: string; after: string }>
): { pass: boolean; hits: RuleHit[] } {
  const base = norm(baselineText);
  const hits: RuleHit[] = [];

  for (const c of changes) {
    if (!c.after) continue;
    // Research codes and block ids are not claims (their digits are not numbers).
    const after = claimTokens(cleanCopy(c.after, { keepFlags: true }));
    const before = claimTokens(c.before);

    for (const t of after.certs) if (!base.includes(t)) hits.push({ block_id: c.block_id, token: t, kind: "certification" });
    for (const t of after.numbers) if (!base.includes(t)) hits.push({ block_id: c.block_id, token: t, kind: "number" });
    for (const t of after.superlatives)
      if (!base.includes(t)) hits.push({ block_id: c.block_id, token: t, kind: "superlative" });
    // Names are a SOFT signal (capitalized copy is common); they're passed to
    // the LLM judge as hints but never fail the rule layer on their own.
    for (const t of after.proper) if (!base.includes(t)) hits.push({ block_id: c.block_id, token: t, kind: "name" });

    // Hedge removal: the number survives but its qualifier doesn't.
    const keptNumbers = before.numbers.filter((n) => after.numbers.includes(n));
    if (keptNumbers.length > 0) {
      for (const h of before.hedges) {
        if (!after.hedges.includes(h)) hits.push({ block_id: c.block_id, token: `removed "${h}"`, kind: "hedge_removed" });
      }
    }
  }
  // De-duplicate
  const seen = new Set<string>();
  const unique = hits.filter((h) => {
    const k = `${h.block_id}|${h.kind}|${h.token}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { pass: unique.every((h) => h.kind === "name"), hits: unique };
}

/** Thresholds for combining the three layers (tunable from eval results). */
export const JEV_YES = 0.8;
export const JEV_NO = 0.2;

/**
 * D1 final decision:
 *  - rules fire → "no" (hard, regardless of models)
 *  - LLM says unsupported → "no"
 *  - LLM yes and Jev ≥ JEV_YES → "yes"
 *  - LLM yes and Jev ≤ JEV_NO → "needs_human" (models disagree)
 *  - otherwise (Jev uncertain or errored) → "needs_human"
 */
export function combineD1(
  rulesPass: boolean,
  llmSupported: boolean,
  jev: { p_yes: number; error?: string }
): "yes" | "no" | "needs_human" {
  if (!rulesPass) return "no";
  if (!llmSupported) return "no";
  if (jev.error) return "needs_human";
  if (jev.p_yes >= JEV_YES) return "yes";
  return "needs_human";
}
