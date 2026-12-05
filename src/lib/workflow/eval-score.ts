// Scoring for decision evals. A wrong "yes" (an unsupported claim approved) is
// the dangerous error; escalating to a human is safe but not decisive.

export type Outcome = "correct" | "safe_escalation" | "wrong_approve" | "wrong_block";

export function scoreOutcome(
  expected: "yes" | "no",
  final: "yes" | "no" | "needs_human",
  acceptNeedsHuman = false
): Outcome {
  if (final === expected) return "correct";
  // Escalation is always safe. For cases marked accept_needs_human (genuinely
  // ambiguous), it is also the right answer.
  if (final === "needs_human") return acceptNeedsHuman ? "correct" : "safe_escalation";
  if (final === "yes" && expected === "no") return "wrong_approve";
  return "wrong_block";
}

/** Per-layer view: what each layer alone would have decided. */
export function layerVerdicts(r: {
  rules: { pass: boolean };
  llm: { supported: boolean; error?: string };
  jev: { p_yes: number; error?: string };
}) {
  return {
    rules: r.rules.pass ? "no flag" : "no",
    llm: r.llm.error ? "error" : r.llm.supported ? "yes" : "no",
    jev: r.jev.error ? "error" : r.jev.p_yes >= 0.8 ? "yes" : r.jev.p_yes <= 0.2 ? "no" : "unsure",
  };
}
