import { describe, expect, it } from "vitest";
import { extractBlocks, pageFromBlocks, textToBlocks } from "@/lib/workflow/blocks";
import { applyChanges, liveText, validateChanges, withAddedIds } from "@/lib/workflow/variant";
import { destinationsOf, kindOfHref } from "@/lib/workflow/destinations";
import { rebuildToHtml, rebuildToText } from "@/lib/workflow/rebuild-page";
import { ChangeSchema } from "@/lib/workflow/schemas";

const page = () =>
  extractBlocks(
    pageFromBlocks(
      textToBlocks("# Automate lead qualification\nCall every lead.\n[Build an agent](https://x.test/build)\n## Pricing\n[Contact us](https://x.test/contact-us)"),
      { title: "T" }
    )
  );

describe("the two next steps", () => {
  it("finds the platform (the main button) and the sales destination on the page", () => {
    const { blocks } = page();
    const main = blocks.find((b) => b.text === "Build an agent")!;
    const d = destinationsOf(blocks, main.id);
    expect(d.platform).toMatchObject({ href: "https://x.test/build", label: "Build an agent" });
    expect(d.sales).toMatchObject({ href: "https://x.test/contact-us", label: "Contact us" });
    expect(kindOfHref("/contact-us", d)).toBe("sales");
    expect(kindOfHref("https://x.test/build/", d)).toBe("platform");
    expect(kindOfHref("https://x.test/blog", d)).toBeNull();
  });
});

describe("the full rework's edits", () => {
  it("adds a button only to an existing destination, styled like the page's own", () => {
    const { html, blocks } = page();
    const main = blocks.find((b) => b.text === "Build an agent")!;
    const d = destinationsOf(blocks, main.id);
    const { ok, rejected } = validateChanges(
      [
        { block_id: main.id, op: "add_cta", destination: "sales", after: "Talk to sales", rationale: "r" },
        { block_id: main.id, op: "add_cta", destination: "sales", after: "Talk to sales again", rationale: "duplicate" },
        { block_id: main.id, op: "add_cta", after: "Book a call", rationale: "no destination" },
      ],
      blocks,
      d
    );
    expect(rejected.map((r) => r.reason)).toEqual(["duplicate edit for block", expect.stringMatching(/needs a destination/)]);
    const [add] = withAddedIds(html, ok);
    expect(add.href).toBe("https://x.test/contact-us");
    const out = applyChanges(html, [add]);
    const re = extractBlocks(out).blocks;
    const btn = re.find((b) => b.id === add.added_id)!;
    expect(btn).toMatchObject({ kind: "cta", text: "Talk to sales", href: "https://x.test/contact-us" });
    // Placed right after the main button; ids stay unique.
    expect(re[re.findIndex((b) => b.id === main.id) + 1].id).toBe(add.added_id);
    expect(new Set(re.map((b) => b.id)).size).toBe(re.length);
    // Without a sales link on the page, a sales button is refused.
    const noSales = destinationsOf(blocks.filter((b) => b.text !== "Contact us"), main.id);
    expect(validateChanges([{ block_id: main.id, op: "add_cta", destination: "sales", after: "Talk to sales", rationale: "r" }], blocks, noSales).ok).toHaveLength(0);
  });

  it("keeps review flags out of live copy, and uses a pending claim only once a reviewer confirms it", () => {
    const { html, blocks } = page();
    const p = blocks.find((b) => b.kind === "paragraph")!;
    const { ok } = validateChanges(
      [{ block_id: p.id, op: "rewrite", after: "Call every lead fast [NEEDS PROOF: speed]", pending_after: "Call every lead in 60 seconds", pending_claim: "60 seconds", rationale: "r" }],
      blocks
    );
    expect(ok[0].after).toBe("Call every lead fast");
    expect(liveText(ok[0])).toBe("Call every lead fast");
    expect(applyChanges(html, ok)).not.toContain("60 seconds");
    const confirmed = [{ ...ok[0], use_pending: true }];
    expect(liveText(confirmed[0])).toBe("Call every lead in 60 seconds");
    expect(applyChanges(html, confirmed)).toContain("Call every lead in 60 seconds");
  });

  it("never lets the model mark its own claim as confirmed", () => {
    const parsed = ChangeSchema.parse({ block_id: "b1", op: "rewrite", after: "x", pending_after: "y", use_pending: true, rationale: "r" });
    expect(parsed.use_pending).toBeUndefined();
    expect(ChangeSchema.parse({ block_id: "b1", op: "add_button", destination: "Talk to sales", after: "x", rationale: "r" })).toMatchObject({ op: "add_cta", destination: "sales" });
  });
});

describe("version C as a page", () => {
  it("turns a rebuild's labelled copy into a clean, labelled page", () => {
    const r = {
      status: "ok" as const,
      summary: "s",
      audience: "",
      hypothesis: "",
      page_plan: [],
      additions: [],
      sections: [
        { name: "Hero", copy: "Headline: Turn every enquiry into a site visit\nSubhead: For developers\nCTA: Talk to our team | Build your agent", notes: "" },
        { name: "Value", copy: "Headline: Qualify on what matters\nBullets: Budget; BHK; Locality", notes: "" },
      ],
      hero: { headline: "h", subhead: "", score: 40 },
      hero_alternatives: [],
      after_click: "",
      open_flags: [],
      auto_flags: [],
      models: [],
      created_at: "",
    };
    const text = rebuildToText(r);
    expect(text).toContain("# Turn every enquiry into a site visit");
    expect(text).toContain("CTA: Talk to our team");
    expect(text).toContain("- BHK");
    const blocks = extractBlocks(rebuildToHtml(r, "Version C", "PROPOSAL")).blocks;
    expect(blocks.filter((b) => b.kind === "cta").map((b) => b.text)).toEqual(["Talk to our team", "Build your agent"]);
    expect(rebuildToHtml(r, "Version C", "PROPOSAL · not in the live test")).toContain("PROPOSAL · not in the live test");
  });
});
