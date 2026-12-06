import { describe, expect, it } from "vitest";
import { CHECKLIST, REQUIREMENTS } from "@/lib/workflow/teardown/checklist";
import { mergeChecks, rollup } from "@/lib/workflow/teardown/rollup";
import { PassCSchema, SynthesisSchema, type Teardown } from "@/lib/workflow/teardown/schemas";
import { teardownMarkdown } from "@/lib/workflow/teardown/markdown";
import { defaultRequestFor, PROMPT_DEFAULT_REQUEST, TeardownRequestSchema } from "@/lib/workflow/teardown/request";
import { SYSTEM_HEAD, SYSTEM_TAIL } from "@/lib/workflow/system-prompt";

describe("master prompt checklist", () => {
  it("has every check from the prompt, pillar-tagged, in order", () => {
    expect(CHECKLIST.map((c) => c.id)).toEqual([
      "1.1", "1.2", "1.3", "1.4", "2.1", "2.2", "2.3", "3.1", "3.2", "3.3",
      "4.1", "4.2", "4.3", "4.4", "5.1", "5.2", "6.1", "6.2", "6.3", "6.4", "6.5",
      "7.1", "7.2", "7.3", "7.4", "7.5", "7.6", "7.7", "7.8", "7.9",
    ]);
    expect(new Set(CHECKLIST.map((c) => c.pillar))).toEqual(new Set(["Motivation", "Value", "Anxiety", "CTA"]));
    expect(Object.keys(REQUIREMENTS)).toHaveLength(7);
  });
  it("embeds the teardown framework in the system prompt", () => {
    for (const s of ["<core_principle>", "<scoring_rules>", "Pass A", "Pass B", "Pass C", "<quality_bar>"]) expect(SYSTEM_HEAD + SYSTEM_TAIL).toContain(s);
  });
});

describe("scoring rules", () => {
  it("excludes N/A from totals: possible = 2 × scored checks", () => {
    const res = CHECKLIST.map((c) => ({ id: c.id, score: (c.requirement === 7 ? null : 1) as 0 | 1 | 2 | null, na_reason: "no form", details: "", solution: "" }));
    const r = rollup(mergeChecks(res));
    expect(r.overall.scored).toBe(21);
    expect(r.overall.na).toBe(9);
    expect(r.overall.possible).toBe(42);
    expect(r.overall.earned).toBe(21);
    expect(r.overall.pct).toBe(50);
    expect(r.by_requirement.find((x) => x.requirement === 7)?.pct).toBeNull();
  });

  it("reports the weakest pillar", () => {
    const res = CHECKLIST.map((c) => ({ id: c.id, score: (c.pillar === "CTA" ? 0 : 2) as 0 | 1 | 2, na_reason: "", details: "", solution: "" }));
    expect(rollup(mergeChecks(res)).weakest_pillar).toBe("CTA");
  });

  it("never drops a check: unscored rows become N/A with a visible reason", () => {
    const merged = mergeChecks([{ id: "1.1", score: 2, na_reason: "", details: "x", solution: "—" }]);
    expect(merged).toHaveLength(30);
    expect(merged.find((c) => c.id === "3.3")).toMatchObject({ score: null, na_reason: "Not scored by the model in this run." });
  });

  it("forced N/A wins (e.g. no ad copy for 1.2, no reachable form)", () => {
    const merged = mergeChecks([{ id: "1.2", score: 0, na_reason: "", details: "", solution: "" }], { "1.2": "No ad copy supplied." });
    expect(merged.find((c) => c.id === "1.2")).toMatchObject({ score: null, na_reason: "No ad copy supplied." });
  });

  it("drops checks the model invented when the user asked for none", () => {
    const merged = mergeChecks([{ id: "Anxiety_1", score: 2, na_reason: "", details: "", solution: "" }]);
    expect(merged).toHaveLength(30);
    expect(rollup(merged).by_requirement.some((r) => r.requirement === 8)).toBe(false);
  });

  it("keeps user-added checks and counts them when the user asked", () => {
    const merged = mergeChecks([{ id: "U1", score: 1, na_reason: "", details: "Hindi only", solution: "Add Tamil", item: "Language coverage", pillar: "Value", requirement: 3 }], {}, { allowUserAdded: true });
    expect(merged.at(-1)).toMatchObject({ id: "U1", user_added: true, requirement: 3, pillar: "Value" });
  });

  it("parses loose model scores", () => {
    const r = PassCSchema.parse({ checks: [{ id: 1.1, score: "2 - executed well" }, { id: "1.2", score: "N/A – no ad" }, { id: "1.3", score: "1" }] });
    expect(r.checks.map((c) => [c.id, c.score])).toEqual([["1.1", 2], ["1.2", null], ["1.3", 1]]);
  });
});

describe("request defaults from the prompt", () => {
  it("pre-fills the prompt's company context for its own page only", () => {
    expect(defaultRequestFor(PROMPT_DEFAULT_REQUEST.target_url).company_context).toMatch(/Sarvam AI builds voice agents/);
    expect(defaultRequestFor("https://example.com")).toEqual({});
    expect(TeardownRequestSchema.parse({})).toMatchObject({ company_context: "", additional_pages_in_scope: [] });
  });
});

describe("markdown output format", () => {
  it("has the nine sections in order", () => {
    const checks = mergeChecks(CHECKLIST.map((c) => ({ id: c.id, score: 1 as const, na_reason: "", details: "d", solution: "s" })));
    const synthesis = SynthesisSchema.parse({
      snapshot: "s",
      assumptions: ["a"],
      messaging_flow: { uvp: "u", motivation: ["m"], value: ["v"], anxiety: ["x"], cta: "c" },
      outline: [{ slot: "Hero", headline: "h", content: "c" }, { slot: "Climax", headline: "h", content: "c" }, { slot: "FAQ", headline: "h", content: "c" }],
      top_fixes: [{ rank: 1, problem: "p", fix: "f", checks: ["1.1"], pillar: "Value" }],
      hypothesis: "h",
    });
    const t = {
      version: 1, target_url: "https://x.test", request: {}, pages_reviewed: [{ url: "https://x.test", role: "landing page", note: "n" }],
      capture_limits: ["l"], pass_a: { buyer_hypothesis: {}, rows: [] }, pass_b: { sections_in_order: [], rows: [], ordering_note: "" },
      checks, rollup: rollup(checks), synthesis, hypothesis: "h", chosen_fix: synthesis.top_fixes[0], models: ["m"],
    } as unknown as Teardown;
    const md = teardownMarkdown(t);
    const headings = [...md.matchAll(/^## (\d)\./gm)].map((m) => m[1]);
    expect(headings).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    expect(md).toContain("| Conversion Requirement | Relevant Funnel Page(s) | Pillar | Checklist Item | Score | Details | Potential Solution |");
  });
});
