import { describe, expect, it, vi } from "vitest";

// Every writing call (each teardown pass, the variant writer) must carry the
// voice-of-customer analysis in its system prompt, after the master prompt.
const systems: string[] = [];
vi.mock("@/lib/llm", () => ({
  jsonCall: vi.fn(async (opts: { system: string; user: string; schema: { parse: (x: unknown) => unknown } }) => {
    systems.push(opts.system);
    const u = opts.user;
    const data = u.includes('"changes"')
      ? { changes: [{ block_id: "b1", op: "rewrite", after: "Never miss a lead after 7pm.", rationale: "IN-RE-01" }], summary: "s" }
      : u.includes("Pass A")
        ? { buyer_hypothesis: { source: "messaging_data", motivation: "m", value: "v", anxiety: "a" }, rows: [] }
        : u.includes("Pass B")
          ? { sections_in_order: [], rows: [], ordering_note: "" }
          : u.includes("Snapshot")
            ? { snapshot: "s", assumptions: [], messaging_flow: { uvp: "", motivation: [], value: [], anxiety: [], cta: "" }, outline: [], top_fixes: [{ rank: 1, problem: "p", fix: "f", draft_copy: "", checks: [], pillar: "Value" }], hypothesis: "h" }
            : { checks: [] };
    return { data: opts.schema.parse(data), usage: { model: "test" } };
  }),
}));
vi.mock("@/lib/workflow/teardown/pages", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  inspectPage: vi.fn(async () => ({ ok: false, url: "", role: "post_cta", status: 0, forms: [], behind_login: false })),
}));

const { prepareVoc, vocChoiceRecord, vocSystemBlock } = await import("@/lib/voc");
const { VOC_PROMPT } = await import("@/lib/workflow/teardown/voc-prompt");
const { MASTER_PROMPT } = await import("@/lib/workflow/teardown/master-prompt");
const { runTeardown } = await import("@/lib/workflow/teardown/run");
const { generateVariant } = await import("@/lib/workflow/generate");
const { TeardownRequestSchema } = await import("@/lib/workflow/teardown/request");

const blocks = [
  { id: "b1", kind: "heading", level: 1, text: "Qualify every lead" },
  { id: "b2", kind: "cta", text: "Book a demo", href: "#demo" },
];

describe("voice of customer in the prompts", () => {
  it("is in the system prompt of every teardown call and of the variant writer", async () => {
    const vocSystem = vocSystemBlock(await prepareVoc(vocChoiceRecord({ choice: "connected" }), "Growth lead"));
    await runTeardown({
      targetUrl: null,
      sourceNote: "pasted",
      blocks: blocks as never,
      primaryCta: { id: "b2", text: "Book a demo", href: "#demo" },
      audience: "Growth lead",
      goal: "Book a demo",
      request: TeardownRequestSchema.parse({}),
      vocSystem,
    }).catch(() => undefined); // the stub answers are minimal; only the prompts matter here
    await generateVariant({
      blocks: blocks as never,
      icp: { id: "x", name: "Growth lead", description: "", pains: [], goals: [] } as never,
      intendedAction: "Book a demo",
      primaryCtaId: "b2",
      hypothesis: "h",
      fix: { problem: "p", fix: "f" },
      vocSystem,
    });
    expect(systems.length).toBeGreaterThanOrEqual(5);
    for (const s of systems) expect(s).toContain(VOC_PROMPT);
    expect(systems.slice(0, -1).every((s) => s.startsWith(MASTER_PROMPT))).toBe(true);
  });

  it("is left out when the user skips it", async () => {
    systems.length = 0;
    const vocSystem = vocSystemBlock(await prepareVoc(vocChoiceRecord({ choice: "none" }), "x"));
    expect(vocSystem).toBe("");
  });
});
