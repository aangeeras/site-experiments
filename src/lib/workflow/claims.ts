import "server-only";
import { jsonCall } from "@/lib/llm";
import { jevDecide, type JevConfig, jevConfigFromEnv, type JevResult } from "@/lib/jev";
import { checkClaimRules, combineD1, type RuleHit } from "./claim-rules";
import { ClaimJudgeSchema } from "./schemas";

export type ClaimChange = { block_id: string; before: string; after: string };

export type D1Result = {
  final: "yes" | "no" | "needs_human";
  rules: { pass: boolean; hits: RuleHit[] };
  llm: { supported: boolean; unsupported: Array<{ block_id: string; text: string; why: string }>; model?: string; error?: string };
  jev: JevResult;
};

export const D1_QUESTION = {
  name: "claims_supported",
  instructions:
    "The input shows the ORIGINAL page text and a list of EDITS (before → after). Answer yes only if every product claim in the edited text (numbers, metrics, customers, certifications, guarantees, rankings, capabilities) is stated or directly implied by the original page text. Rewording, shortening, reordering and changing emphasis are fine. Making a claim stronger, more specific, or removing a qualifier like 'up to' is NOT supported.",
};

export function d1Input(baselineText: string, changes: ClaimChange[]): string {
  return `ORIGINAL PAGE TEXT:\n${baselineText.slice(0, 60_000)}\n\nEDITS:\n${changes
    .map((c, i) => `${i + 1}. [${c.block_id}] "${c.before}" → "${c.after}"`)
    .join("\n")}`;
}

/** D1: does the variant keep only supported product claims? Rules → LLM → Jev. */
export async function decideClaimsSupported(
  baselineText: string,
  changes: ClaimChange[],
  opts: { jev?: JevConfig; jevMock?: number } = {}
): Promise<D1Result> {
  const textChanges = changes.filter((c) => c.after && c.after !== c.before);
  const rules = checkClaimRules(baselineText, textChanges);
  const input = d1Input(baselineText, textChanges);

  let llm: D1Result["llm"];
  try {
    const { data, usage } = await jsonCall({
      schema: ClaimJudgeSchema,
      system:
        "You are a strict claims reviewer for marketing copy. You check that edited copy makes no product claim the original page does not support.",
      user: `${D1_QUESTION.instructions}\n\n${input}\n${
        rules.hits.length ? `\nRule-based flags to consider (may be false positives): ${JSON.stringify(rules.hits)}` : ""
      }\n\nReturn JSON: {"supported": boolean, "unsupported": [{"block_id","text","why"}]}`,
      temperature: 0,
    });
    llm = { ...data, model: usage.model };
  } catch (e) {
    llm = { supported: false, unsupported: [], error: e instanceof Error ? e.message : String(e) };
  }

  const jev = await jevDecide(D1_QUESTION, input, opts.jev ?? jevConfigFromEnv(), opts.jevMock);
  // A rules veto stands even if the LLM call failed; otherwise an LLM failure
  // can only escalate to a human, never pass.
  const final = !rules.pass ? "no" : llm.error ? "needs_human" : combineD1(rules.pass, llm.supported, jev);
  return { final, rules, llm, jev };
}
