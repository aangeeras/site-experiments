import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assembleSystemPrompt } from "@/lib/workflow/assemble-system-prompt";
import { SYSTEM_HEAD, SYSTEM_TAIL } from "@/lib/workflow/system-prompt";
import { CHECKLIST, REQUIREMENTS } from "@/lib/workflow/teardown/checklist";
import { VOC_PROMPT } from "@/lib/workflow/teardown/voc-prompt";

const { buildSystemPrompt } = await import("@/lib/workflow/prompt");
const { vocChoiceRecord, prepareVoc } = await import("@/lib/voc");

const SYSTEM = buildSystemPrompt(null);
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
/** Where a section opens: its tag at the start of a line (mentions like `<grounding>` inside text don't count). */
const opens = (tag: string) => [...SYSTEM.matchAll(new RegExp(`^${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "gm"))].map((m) => m.index!);
const section = (tag: string) => {
  const m = SYSTEM.match(new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`));
  if (!m) throw new Error(`no <${tag}>`);
  return m[0];
};

describe("the agent's system prompt", () => {
  it("is generated from prompts/system/ and up to date (npm run gen:prompt)", () => {
    const built = assembleSystemPrompt((f) => readFileSync(`prompts/system/${f}`, "utf8"));
    expect(SYSTEM_HEAD).toBe(built.head);
    expect(SYSTEM_TAIL).toBe(built.tail);
  });

  it("has the agreed sections in the agreed order", () => {
    const order = [
      "You are a senior B2B conversion copywriter",
      "<voice_of_customer",
      '<uvp_positioning format="json">',
      '<reference_example source="petdoors.com, B2C">',
      "<core_principle>",
      "<calls_to_action>",
      "<assignment_rules>",
      "<grounding>",
      "<inputs>",
      "<phase_1_teardown>",
      "<research_process>",
      "<analysis_passes>",
      "<checklist>",
      "<scoring_rules>",
      "<phase_2_rebuild>",
      "<rebuild_steps>",
      "<uvp_method>",
      "<editing_method>",
      "<feature_sections>",
      "<ab_variant_mode>",
      "<output_format>",
      "<quality_bar>",
    ];
    for (const s of order) expect(opens(s), s).toHaveLength(1);
    const at = order.map((s) => opens(s)[0]);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("holds the voice of customer once, verbatim", () => {
    expect(count(SYSTEM, VOC_PROMPT)).toBe(1);
    expect(opens("<voice_of_customer")).toHaveLength(1);
  });

  it("holds the UVP study unchanged, with its preamble", () => {
    const sec = section("uvp_positioning");
    const json = sec.slice(sec.indexOf("{"), sec.lastIndexOf("}") + 1);
    expect(JSON.parse(json)).toEqual(JSON.parse(readFileSync("prompts/system/uvp-positioning.json", "utf8")));
    expect(sec).toContain("treat them as recommendations to flag, never as copy to use as-is");
  });

  it("holds the methods and the example from the supplied files", () => {
    for (const f of ["uvp-method.md", "reference-example-petdoors.md"]) expect(SYSTEM).toContain(readFileSync(`prompts/system/${f}`, "utf8").trim());
    // The editing method, with the old style line merged in.
    expect(section("editing_method")).toContain("Write everything in plain, direct language for a marketing team");
    expect(SYSTEM).not.toContain("<copy_style>");
  });

  it("drops what was asked to go, and fixes the research step", () => {
    for (const s of ["<messaging_framework>", "<page_template>", "<how_to_use_user_input>", "Load the target URL"]) expect(SYSTEM).not.toContain(s);
    expect(section("research_process")).toContain("Read the supplied HTML of the page");
    expect(section("core_principle")).toContain("These run as a story.");
    expect(section("inputs")).toContain('mark it N/A with the reason "Excluded by user."');
  });

  it("has every checklist item and defines the Conversion Requirements and the Assumptions", () => {
    const sec = section("checklist");
    for (const c of CHECKLIST) expect(sec).toContain(`${c.id} [${c.pillar}]`);
    for (const [n, name] of Object.entries(REQUIREMENTS)) expect(sec).toContain(`${n}. ${name}`);
    expect(sec).toContain("**Conversion Requirements**");
    expect(section("output_format")).toContain("The **Assumptions** section lists");
  });

  it("A/B mode carries version B into every section, within the hard rules", () => {
    const sec = section("ab_variant_mode");
    for (const s of [
      "`task: ab_variant`",
      "You may ONLY:",
      '"rewrite"',
      '"cta": replace the label of an existing button. Its link destination never changes',
      '"move_before"',
      '"add_cta": add a button after an existing block, leading to one of the two destinations',
      "Rework every section, not just the hero",
      "Preserve every supported product claim, and never strengthen a claim or drop qualifiers like \"up to\".",
      '"pending_after"',
      "the safe text is what goes live unless they confirm",
      "Never write a forbidden claim",
      "One hypothesis for the whole page: version B's.",
    ])
      expect(sec).toContain(s);
  });

  it("states the assignment's fixed rules, the claim tiers and the CTA choices", () => {
    const rules = section("assignment_rules");
    for (const s of ["audience, its intended action and one testable hypothesis", "no internal analytics", "Preserve every supported product claim", "approval", "simulated"]) expect(rules).toContain(s);
    const g = section("grounding");
    for (const s of ["**Supported**", "**Pending**", "**Forbidden**", "people from the research presented as customers"]) expect(g).toContain(s);
    const cta = section("calls_to_action");
    for (const s of ["**Read on**", "**Build an agent**", "**Talk to sales**", "no other destinations", "Decide from the analysis", "a click on either action"]) expect(cta).toContain(s);
    const p2 = section("phase_2_rebuild");
    for (const s of ["**Version B, all industries**", "**Version C, one industry**", "previewed but not tested"]) expect(p2).toContain(s);
    const plan = section("page_plan");
    for (const s of ["Rebuild on the current page, not beside it.", "**keep**", "**rewrite**", "**repurpose**", "**cut**", "at most two folds", "Never keep a section only because it exists"]) expect(plan).toContain(s);
    const ab = section("ab_variant_mode");
    for (const s of ['"remove_section"', '"add_section"', "Follow the version's page plan"]) expect(ab).toContain(s);
  });

  it("has one grounding block with the merged rules", () => {
    const g = section("grounding");
    expect(opens("<grounding>")).toHaveLength(1);
    for (const s of ["not the product", "Preserve every supported product claim", 'qualifiers like "up to"', "[NEEDS PROOF", "IN-LEN-15", "A/B variant mode"]) expect(g).toContain(s);
  });

  it("is identical on every run with the built-in voice of customer (cacheable)", async () => {
    const a = buildSystemPrompt(await prepareVoc(vocChoiceRecord({ choice: "connected" }), "ICP one"));
    const b = buildSystemPrompt(await prepareVoc(vocChoiceRecord({ choice: "connected" }), "a different ICP"));
    expect(a).toBe(b);
    expect(a).toBe(SYSTEM);
    // Swapping or skipping the research changes only that section.
    const none = buildSystemPrompt(vocChoiceRecord({ choice: "none" }));
    expect(none.startsWith(SYSTEM_HEAD) && none.endsWith(SYSTEM_TAIL)).toBe(true);
    expect(none).not.toContain(VOC_PROMPT);
    expect(none).toContain("Not supplied for this run");
  });

  it("stays a size gpt-oss-120b can take with room for the page and the answer", () => {
    expect(SYSTEM.length).toBeLessThan(175_000); // ~45k tokens of a 131k context
  });
});
