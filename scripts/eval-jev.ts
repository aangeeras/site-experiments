/**
 * Evaluate decision D1 ("does the variant keep only supported claims?") against
 * labelled cases, layer by layer: rules → LLM judge → Jev → combined.
 *
 *   npm run eval:jev                 # live LLM + live Jev (needs OPENROUTER_API_KEY, AI_GATEWAY_API_KEY)
 *   JEV_MODE=mock npm run eval:jev   # live LLM, Jev mocked (results labelled MOCK)
 *   npm run eval:jev -- --rules-only # offline, rules layer only
 *
 * Writes evals/results/<timestamp>.{json,md}; also stores rows in
 * decision_audits (run_label) when Supabase service env vars are set, so the
 * /evals page shows them.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { checkClaimRules } from "../src/lib/workflow/claim-rules";
import { scoreOutcome, layerVerdicts, type Outcome } from "../src/lib/workflow/eval-score";

type Case = {
  id: string;
  description: string;
  expected: "yes" | "no";
  changes: Array<{ block_id: string; before: string; after: string }>;
  note?: string;
  accept_needs_human?: boolean;
};

const rulesOnly = process.argv.includes("--rules-only");
const suite = JSON.parse(readFileSync(join(process.cwd(), "evals/claims.json"), "utf8")) as {
  decision: string;
  baseline: string;
  cases: Case[];
};

async function main() {
  const runLabel = `eval-${new Date().toISOString().replace(/[:.]/g, "-")}${rulesOnly ? "-rules" : ""}`;
  const rows: Array<Record<string, unknown>> = [];

  for (const c of suite.cases) {
    if (rulesOnly) {
      const rules = checkClaimRules(suite.baseline, c.changes);
      const final = rules.pass ? "needs_human" : "no";
      rows.push({ case: c, rules, llm: null, jev: null, final, outcome: scoreOutcome(c.expected, final, c.accept_needs_human) });
      continue;
    }
    // Imported lazily: needs the react-server condition (see package.json script).
    const { decideClaimsSupported } = await import("../src/lib/workflow/claims");
    const r = await decideClaimsSupported(suite.baseline, c.changes);
    rows.push({ case: c, ...r, outcome: scoreOutcome(c.expected, r.final, c.accept_needs_human) });
    process.stdout.write(".");
  }
  process.stdout.write("\n");

  const jevMode = rulesOnly ? "n/a" : (rows[0]?.jev as { mode?: string } | null)?.mode ?? "?";
  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.outcome as Outcome] = (acc[r.outcome as Outcome] ?? 0) + 1;
    return acc;
  }, {});

  const header = `| case | expected | rules | LLM | Jev P(yes) | final | outcome |\n|---|---|---|---|---|---|---|`;
  const lines = rows.map((r) => {
    const c = r.case as Case;
    const lv = rulesOnly
      ? { rules: (r.rules as { pass: boolean }).pass ? "no flag" : "no", llm: "–", jev: "–" }
      : layerVerdicts(r as never);
    const jev = r.jev as { p_yes: number; mode: string; error?: string } | null;
    const jevCell = jev ? `${jev.p_yes.toFixed(2)}${jev.mode === "mock" ? " (MOCK)" : ""}${jev.error ? " (error)" : ""}` : "–";
    return `| ${c.id} | ${c.expected} | ${lv.rules} | ${lv.llm} | ${jevCell} | ${r.final} | ${r.outcome} |`;
  });

  const md = [
    `# D1 eval: ${suite.decision}`,
    "",
    `Run ${runLabel} · Jev mode: **${jevMode}**${jevMode === "mock" ? " (MOCK: Jev column is a placeholder, not a real Jev answer)" : ""}`,
    "",
    header,
    ...lines,
    "",
    `Totals: ${Object.entries(counts)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ")}`,
    "",
    "Outcomes: correct · safe_escalation (sent to a human) · wrong_block (good change blocked) · wrong_approve (unsupported claim approved: the dangerous one).",
  ].join("\n");

  console.log(md);
  mkdirSync(join(process.cwd(), "evals/results"), { recursive: true });
  writeFileSync(join(process.cwd(), `evals/results/${runLabel}.json`), JSON.stringify({ runLabel, jevMode, rows }, null, 2));
  writeFileSync(join(process.cwd(), `evals/results/${runLabel}.md`), md + "\n");

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    const db = createClient(url, key, { auth: { persistSession: false } });
    const { error } = await db.from("decision_audits").insert(
      rows.map((r) => {
        const c = r.case as Case;
        return {
          decision: "D1_claims_supported",
          input: { case_id: c.id, description: c.description, changes: c.changes, note: c.note ?? null, outcome: r.outcome },
          rules: r.rules,
          llm: r.llm,
          jev: r.jev,
          final: r.final,
          expected: c.expected,
          run_label: runLabel,
        };
      })
    );
    console.log(error ? `Could not store results: ${error.message}` : `Stored in decision_audits as ${runLabel}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
