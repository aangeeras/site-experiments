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

// The variant writer's rules as they were before the merge, word for word.
const AB_RULES = [
  "You write one A/B test variant of a web page for a specific ICP. You may ONLY:",
  '- "rewrite": replace the text of an existing block (keep roughly similar length unless the hypothesis needs shorter copy),',
  '- "cta": replace the label of an existing CTA block (its link destination never changes),',
  '- "move_before": move a block (with its section) before another block to change content hierarchy.',
  'Hard rules: preserve every supported product claim; never add numbers, customer names, certifications, guarantees, rankings or capabilities that are not already on the page; never strengthen a claim or drop qualifiers like "up to". Do not add speed, time-frame or outcome promises ("fast", "in minutes", "this quarter", "look credible") unless the page already makes them.',
  "The ICP's pains and goals describe the READER. Use them to choose which existing claims to lead with and how to address the reader, never as new promises about what the product does. Test ONE hypothesis: every edit must serve it.",
];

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

  it("keeps the A/B variant writer's rules word for word, only in that mode", () => {
    const sec = section("ab_variant_mode");
    for (const rule of AB_RULES) {
      expect(sec).toContain(rule);
      expect(count(SYSTEM, rule)).toBe(1);
    }
    expect(sec).toContain("`task: ab_variant`");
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
