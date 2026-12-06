import { describe, expect, it } from "vitest";
import { extractBlocks, pageFromBlocks, textToBlocks } from "@/lib/workflow/blocks";
import { applyChanges, liveText, validateChanges, withAddedIds } from "@/lib/workflow/variant";
import { pageSections, sectionsForPrompt } from "@/lib/workflow/sections";
import { coverageGaps, sectionGroups } from "@/lib/workflow/generate";
import { RebuildSchema } from "@/lib/workflow/teardown/schemas";
import { renderArm } from "@/lib/workflow/sandbox";

const page = () =>
  extractBlocks(
    pageFromBlocks(
      textToBlocks(
        "# Automate lead qualification\nOur agents call every lead.\n[Build an agent](https://x.test/build)\n## From interest to action\nThe agent asks about budget.\n## Other use cases\nCollections and renewals.\n## Talk to us\n[Contact us](https://x.test/contact-us)"
      ),
      { title: "T" }
    )
  );

describe("the current page's sections", () => {
  it("splits the page at its main headings and lists them for the rebuild", () => {
    const { blocks } = page();
    const s = pageSections(blocks);
    expect(s.map((x) => [x.key, x.heading, x.block_ids.length])).toEqual([
      ["S1", "Automate lead qualification", 3],
      ["S2", "From interest to action", 2],
      ["S3", "Other use cases", 2],
      ["S4", "Talk to us", 2],
    ]);
    expect(sectionsForPrompt(s, blocks)).toContain(`S3 [${s[2].heading_id}] "Other use cases" (2 blocks): Collections and renewals.`);
  });

  it("reads the plan the rebuild returns, tolerating loose section names and decisions", () => {
    const r = RebuildSchema.parse({
      summary: "x",
      page_plan: [
        { section: "S1", job_today: "hero", decision: "Rewrite", new_job: "hero for buyers" },
        { section: 3, job_today: "other products", decision: "CUT" },
        { section: "s2", job_today: "how it works", decision: "move it" },
      ],
      additions: [{ slot: "FAQ", layout_from: "S2", after: "S4" }],
      sections: [
        { name: "Hero", copy: "a" },
        { name: "Value", copy: "b" },
        { name: "FAQ", copy: "c" },
      ],
      hero: { headline: "h", score: 40 },
    });
    expect(r.page_plan.map((p) => [p.section, p.decision])).toEqual([
      ["S1", "rewrite"],
      ["S3", "cut"],
      ["S2", "rewrite"],
    ]);
    expect(r.additions[0]).toMatchObject({ slot: "FAQ", layout_from: "S2", after: "S4" });
  });
});

describe("cutting and adding sections", () => {
  it("removes a whole section, leaving reviewers a marker that visitors never see", () => {
    const { html, blocks } = page();
    const s = pageSections(blocks);
    const { ok, rejected } = validateChanges([{ block_id: s[2].heading_id!, op: "remove_section", rationale: "plan: cut S3" }], blocks, {});
    expect(rejected).toEqual([]);
    const out = applyChanges(html, withAddedIds(html, ok));
    expect(out).not.toContain("Collections and renewals.");
    expect(out).toContain("Removed in this version: “Other use cases”");
    expect(out).toContain("Talk to us"); // the next section stays
    const live = renderArm({ html: out, experimentId: "e", primaryCtaId: null, arm: "B", track: true, nonce: "n" });
    expect(live).not.toContain("Removed in this version");
  });

  it("only cuts a section from its heading", () => {
    const { blocks } = page();
    const para = blocks.find((b) => b.kind === "paragraph")!;
    const { ok, rejected } = validateChanges([{ block_id: para.id, op: "remove_section", rationale: "" }], blocks, {});
    expect(ok).toEqual([]);
    expect(rejected[0].reason).toMatch(/needs a section's heading/);
  });

  it("adds a section after a section, in another section's layout, with the new words only", () => {
    const { html, blocks } = page();
    const s = pageSections(blocks);
    const { ok, rejected } = validateChanges(
      [
        {
          block_id: s[1].heading_id!,
          op: "add_section",
          target_block_id: s[2].heading_id!,
          after: "Questions buyers ask",
          body: "Short answers.",
          bullets: ["Which languages?", "Which CRMs?"],
          rationale: "plan: FAQ",
        },
        // the template section is cut in the same version: the new section still gets its layout
        { block_id: s[2].heading_id!, op: "remove_section", rationale: "plan: cut S3" },
      ],
      blocks,
      {}
    );
    expect(rejected).toEqual([]);
    const changes = withAddedIds(html, ok);
    expect(liveText(changes[0])).toBe("Questions buyers ask\nShort answers.\nWhich languages?\nWhich CRMs?");
    const out = applyChanges(html, changes);
    const sec = out.match(/<section data-xp-id="[^"]+" data-xp-added="1"[^>]*>.*?<\/section>/s)![0];
    expect(sec).toContain("<h2>Questions buyers ask</h2>");
    expect(sec).toContain("<li>Which CRMs?</li>");
    expect(sec).not.toContain("Collections"); // none of the template's words
    // after S2's content, before the next section
    expect(out.indexOf("The agent asks about budget.")).toBeLessThan(out.indexOf("Questions buyers ask"));
    expect(out.indexOf("Questions buyers ask")).toBeLessThan(out.indexOf("Talk to us"));
  });

  it("needs a layout and a headline for a new section", () => {
    const { blocks } = page();
    const h = pageSections(blocks)[1].heading_id!;
    const { rejected } = validateChanges(
      [
        { block_id: h, op: "add_section", after: "FAQ", rationale: "" },
        { block_id: h, op: "add_section", target_block_id: h, rationale: "" },
      ],
      blocks,
      {}
    );
    expect(rejected.map((r) => r.reason)).toEqual([expect.stringMatching(/target_block_id/), expect.stringMatching(/headline/)]);
  });
});

describe("checking the edits against the page plan", () => {
  it("reports each planned section no edit carries out, and each addition not added", () => {
    const { blocks } = page();
    const s = pageSections(blocks);
    const plan = [
      { section: "S1", job_today: "", decision: "rewrite" as const, new_job: "", position: "", note: "" },
      { section: "S2", job_today: "", decision: "keep" as const, new_job: "", position: "", note: "" },
      { section: "S3", job_today: "", decision: "cut" as const, new_job: "", position: "", note: "" },
      { section: "S4", job_today: "", decision: "repurpose" as const, new_job: "", position: "", note: "" },
    ];
    const additions = [{ slot: "FAQ", layout_from: "S2", after: "S2" }];
    const all = coverageGaps([], plan, additions, s);
    expect(all.plan.map((p) => p.section)).toEqual(["S1", "S3", "S4"]); // keep needs nothing
    expect(all.additions).toHaveLength(1);

    const done = coverageGaps(
      [
        { block_id: s[0].block_ids[1], op: "rewrite" },
        { block_id: s[2].heading_id!, op: "remove_section" },
        { block_id: s[3].block_ids[1], op: "cta" },
        { block_id: s[1].heading_id!, op: "add_section" },
      ],
      plan,
      additions,
      s
    );
    expect(done).toEqual({ plan: [], additions: [] });
    // a sample image or a move alone does not carry out a rewrite
    expect(coverageGaps([{ block_id: s[0].heading_id!, op: "visual_note" }], plan.slice(0, 1), [], s).plan).toHaveLength(1);
  });
});

describe("splitting a long page for the writer", () => {
  const sized = (sizes: number[]) => sizes.map((n, i) => ({ index: i + 1, key: `S${i + 1}`, heading_id: `h${i}`, heading: `H${i}`, block_ids: Array.from({ length: n }, (_, k) => `b${i}_${k}`) }));
  it("keeps a short page in one call, and splits a long one into up to three runs in page order", () => {
    expect(sectionGroups(sized([20, 30, 40, 20]))).toHaveLength(1);
    const two = sectionGroups(sized([40, 40, 40, 40, 40]));
    expect(two.map((g) => g.map((s) => s.key))).toEqual([["S1", "S2", "S3"], ["S4", "S5"]]);
    const three = sectionGroups(sized([10, 60, 20, 30, 40, 50, 15, 30, 25]));
    expect(three).toHaveLength(3);
    expect(three.flat().map((s) => s.key)).toEqual(["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9"]);
    expect(three.every((g) => g.length > 0)).toBe(true);
  });
});
