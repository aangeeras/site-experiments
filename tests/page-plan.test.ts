import { describe, expect, it } from "vitest";
import { extractBlocks, pageFromBlocks, textToBlocks } from "@/lib/workflow/blocks";
import { applyChanges, liveText, validateChanges, withAddedIds } from "@/lib/workflow/variant";
import { pageSections, sectionsForPrompt } from "@/lib/workflow/sections";
import { coverageGaps, heroEdits, sectionGroups } from "@/lib/workflow/generate";
import { RebuildSchema } from "@/lib/workflow/teardown/schemas";
import { renderArm } from "@/lib/workflow/sandbox";
import { cleanCopy } from "@/lib/workflow/copy-clean";
import { checkClaimRules } from "@/lib/workflow/claim-rules";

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

  it("starts the page at its main heading: the site's header and menu are not a section", () => {
    const { blocks } = page();
    const banner = { ...blocks[0], id: "b0", kind: "cta" as const, text: "New model is live. Try it now", order: -1, nav: true };
    const s = pageSections([banner, ...blocks]);
    expect(s[0]).toMatchObject({ key: "S1", heading: "Automate lead qualification" });
    expect(s.flatMap((x) => x.block_ids)).not.toContain("b0");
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

  it("never cuts the section that holds the main button", () => {
    const { html, blocks } = page();
    const s = pageSections(blocks);
    const main = blocks.find((b) => b.kind === "cta" && b.text === "Build an agent")!;
    const cut = (id: string) => validateChanges([{ block_id: id, op: "remove_section", rationale: "plan: cut" }], blocks, {}, { html, primaryCtaId: main.id });
    const hero = cut(s[0].heading_id!);
    expect(hero.ok).toEqual([]);
    expect(hero.rejected[0].reason).toMatch(/holds the main button/);
    expect(cut(s[2].heading_id!).ok).toHaveLength(1); // other sections can still go
  });

  it("keeps new text fitting its slot, and leaves the site's header alone", () => {
    const { blocks } = page();
    const title = blocks.find((b) => b.text === "From interest to action")!;
    const button = blocks.find((b) => b.text === "Build an agent")!;
    const long = "Leads that wait even a few minutes turn into missed opportunities and you can lose a large share of prospects before anyone calls";
    const v = (cs: Parameters<typeof validateChanges>[0], bs = blocks) => validateChanges(cs, bs, {});
    expect(v([{ block_id: title.id, op: "rewrite", after: long, rationale: "" }]).rejected[0].reason).toMatch(/too long for its place/);
    expect(v([{ block_id: title.id, op: "rewrite", after: "Turn every call into a qualified lead", rationale: "" }]).ok).toHaveLength(1);
    expect(v([{ block_id: button.id, op: "rewrite", after: "Reach old leads", rationale: "" }]).rejected[0].reason).toMatch(/is a button/);
    expect(v([{ block_id: button.id, op: "cta", after: "Start qualifying leads in every Indian language today", rationale: "" }]).rejected[0].reason).toMatch(/at most 6 words/);
    expect(v([{ block_id: button.id, op: "cta", after: "Start qualifying leads", rationale: "" }]).ok).toHaveLength(1);
    // A banner before the main heading is the site's, not the page's.
    const banner = { ...blocks[0], id: "b0", kind: "paragraph" as const, text: "New model is live", order: -1 };
    expect(v([{ block_id: "b0", op: "rewrite", after: "Qualify every lead", rationale: "" }], [banner, ...blocks]).rejected[0].reason).toMatch(/site's header/);
  });

  it("refuses edits that only change punctuation, and lines used twice or copied from a button", () => {
    const { blocks } = page();
    const title = blocks.find((b) => b.text === "From interest to action")!;
    const other = blocks.find((b) => b.text === "Other use cases")!;
    const button = blocks.find((b) => b.text === "Build an agent")!;
    const v = (cs: Parameters<typeof validateChanges>[0]) => validateChanges(cs, blocks, {});
    expect(v([{ block_id: title.id, op: "rewrite", after: "From interest – to action!", rationale: "" }]).rejected[0].reason).toMatch(/only punctuation/);
    const twice = v([
      { block_id: title.id, op: "rewrite", after: "Secure and auditable", rationale: "" },
      { block_id: other.id, op: "rewrite", after: "Secure and auditable", rationale: "" },
    ]);
    expect(twice.ok).toHaveLength(1);
    expect(twice.rejected[0].reason).toMatch(/each line appears once/);
    const copied = v([
      { block_id: button.id, op: "cta", after: "Build my lead qualifier", rationale: "" },
      { block_id: title.id, op: "rewrite", after: "Build my lead qualifier", rationale: "" },
    ]);
    expect(copied.rejected[0].reason).toMatch(/is a button label/);
  });

  it("lets the main headline carry a long new promise, and puts the promise in the hero when no edit did", () => {
    const { blocks } = page();
    const h1 = blocks.find((b) => b.kind === "heading" && b.level === 1)!;
    const promise = "Your reps only talk to ready leads – AI voice agents qualify every inbound enquiry instantly";
    expect(validateChanges([{ block_id: h1.id, op: "rewrite", after: promise, rationale: "" }], blocks, {}).ok).toHaveLength(1);
    const s = pageSections(blocks);
    const hero = heroEdits([], blocks, s, { hero: { headline: promise, subhead: "In any Indian language.", score: 40 } });
    expect(hero.map((e) => [e.block_id, e.after])).toEqual([
      [h1.id, promise],
      [blocks.find((b) => b.kind === "paragraph")!.id, "In any Indian language."],
    ]);
    expect(heroEdits([{ block_id: h1.id, op: "rewrite" }], blocks, s, { hero: { headline: promise, subhead: "", score: 40 } })).toEqual([]);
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

describe("research codes never reach the page", () => {
  it("takes codes, block ids and notes out of copy, and leaves everything else", () => {
    expect(cleanCopy("A lead's first call decides win or loss (IN-RE-13).")).toBe("A lead's first call decides win or loss.");
    expect(cleanCopy("Handles Hindi, Hinglish and code-mix (IN-LEN-15, IN-WLT-08).")).toBe("Handles Hindi, Hinglish and code-mix.");
    expect(cleanCopy("Trust Center link (b117).")).toBe("Trust Center link.");
    expect(cleanCopy("Set up in minutes (b71-b85 steps).")).toBe("Set up in minutes.");
    expect(cleanCopy("Hand off to a live agent (N04).")).toBe("Hand off to a live agent.");
    expect(cleanCopy("From ₹3/min – lowest in market (pending proof).")).toBe("From ₹3/min – lowest in market.");
    expect(cleanCopy("Replies fast [NEEDS PROOF: latency]")).toBe("Replies fast");
    expect(cleanCopy("Replies fast [NEEDS PROOF: latency]", { keepFlags: true })).toBe("Replies fast [NEEDS PROOF: latency]");
    // Not research codes: kept.
    expect(cleanCopy("Works with Salesforce (and Zoho), N95 masks, 24/7.")).toBe("Works with Salesforce (and Zoho), N95 masks, 24/7.");
  });

  it("the claims check doesn't read a code's digits as a number", () => {
    const base = "Voice agents call every lead.";
    expect(checkClaimRules(base, [{ block_id: "b1", before: "", after: "Every lead gets a call (IN-RE-13, N04)." }]).hits.filter((h) => h.kind === "number")).toEqual([]);
    expect(checkClaimRules(base, [{ block_id: "b1", before: "", after: "Calls 3,000 leads at once." }]).hits.some((h) => h.kind === "number")).toBe(true);
  });

  it("strips codes from edits before they go live", () => {
    const { blocks } = page();
    const h = pageSections(blocks)[0].heading_id!;
    const { ok } = validateChanges([{ block_id: h, op: "rewrite", after: "Call every lead in their language (IN-LEN-15)", rationale: "N05" }], blocks, {});
    expect(ok[0].after).toBe("Call every lead in their language");
    expect(ok[0].rationale).toBe("N05"); // codes stay in the rationale
  });
});

describe("buttons keep the page's own style", () => {
  it("a new label goes inside the button's styled markup, and an added button copies the page's sales button", async () => {
    const { extractBlocks: ex } = await import("@/lib/workflow/blocks");
    const html =
      '<html><body><h1>Hero</h1><a href="https://x.test/build"><button class="dark"><span class="glow"></span><span class="label">Build an agent</span></button></a>' +
      '<nav><a href="/contact-us"><button class="pill"><span class="label">Contact Us</span></button></a></nav></body></html>';
    const { html: h, blocks } = ex(html, "https://x.test/page");
    const cta = blocks.find((b) => b.text === "Build an agent")!;
    const dest = { platform: { href: "https://x.test/build", label: "Build an agent" }, sales: { href: "https://x.test/contact-us", label: "Contact Us" } };
    const { ok, rejected } = validateChanges(
      [
        { block_id: cta.id, op: "cta", after: "Start qualifying leads now", rationale: "" },
        { block_id: cta.id, op: "add_cta", destination: "sales", after: "Talk to sales", rationale: "" },
      ],
      blocks,
      dest as never
    );
    expect(rejected).toEqual([]);
    const out = applyChanges(h, withAddedIds(h, ok));
    expect(out).toMatch(/<button class="dark"[^>]*><span class="glow"><\/span><span class="label">Start qualifying leads now<\/span><\/button>/);
    expect(out).toMatch(/<button class="pill"[^>]*><span class="label">Talk to sales<\/span><\/button>/);
  });
});
