import { describe, expect, it } from "vitest";
import { extractBlocks, pageFromBlocks, textToBlocks } from "@/lib/workflow/blocks";
import { composeFromRebuild, parseSectionCopy } from "@/lib/workflow/compose";
import { applyChanges, splitBullet, validateChanges, withAddedIds } from "@/lib/workflow/variant";
import { destinationsOf } from "@/lib/workflow/destinations";

const page = () =>
  extractBlocks(
    pageFromBlocks(
      textToBlocks(
        "# Automate lead qualification\nOur agents call every lead.\n[Build an agent](https://x.test/build)\n## From interest to action\nThe agent asks about budget.\n## Other use cases\nCollections and renewals.\n## Talk to us\n[Contact us](https://x.test/contact-us)"
      ),
      { title: "T" }
    )
  );

const rebuild = (plan: Array<{ section: string; decision: string }> = []) => ({
  hero: { headline: "Your reps only talk to ready leads", subhead: "Voice agents qualify every enquiry in the caller's language", score: 40 },
  cta_plan: { lead: "platform" as const, platform_label: "Start qualifying leads", sales_label: "Talk to sales", placement: "" },
  page_plan: plan.map((p) => ({ job_today: "", new_job: "", position: "", note: "", ...p })) as never,
  sections: [
    { name: "Hero", copy: "Headline: Your reps only talk to ready leads", notes: "" },
    { name: "Motivation", copy: "Headline: Cold leads drain your team\nBody: Leads cool before anyone calls back.\nBullets:\n- Calls the moment a form comes in\n- Works after hours", notes: "" },
    { name: "Value", copy: "Headline: Qualify on what matters\nBullets: Budget; Location; Timeline", notes: "" },
    { name: "Anxiety", copy: "Headline: Your brand stays safe\nBody: Answers come only from your approved content.", notes: "" },
    { name: "FAQ", copy: "Headline: Questions buyers ask\nBody:\nQ: Which languages?\nA: Hindi, English and more.\nQ: Does it work with my CRM?\nA: Yes.", notes: "" },
  ],
});

function render(plan?: Array<{ section: string; decision: string }>) {
  const { html, blocks } = page();
  const main = blocks.find((b) => b.text === "Build an agent")!;
  const destinations = destinationsOf(blocks, main.id);
  const composed = composeFromRebuild({ blocks, rebuild: rebuild(plan), destinations, primaryCtaId: main.id });
  const { ok, rejected } = validateChanges(composed, blocks, destinations, { html, primaryCtaId: main.id });
  return { ok, rejected, out: applyChanges(html, withAddedIds(html, ok)) };
}

describe("the analysis's page, carried onto the live page by code", () => {
  it("reads a section's headline, body, bullets (one per line or on one line) and FAQ pairs", () => {
    expect(parseSectionCopy("Headline: A\nBody: B\nBullets:\n- one\n- two\nCTA: Go")).toEqual({ headline: "A", body: "B", bullets: ["one", "two"], cta: "Go" });
    expect(parseSectionCopy("Headline: A\nBullets: x; y; z").bullets).toEqual(["x", "y", "z"]);
    expect(parseSectionCopy("Headline: FAQ\nBody:\nQ: Which?\nA: This.").bullets).toEqual(["Which? – This."]);
  });

  it("splits a bullet into a card's title and its line; a quote is never a title", () => {
    expect(splitBullet("Live transfer – the call moves to a person with full context")).toEqual({ title: "Live transfer", body: "the call moves to a person with full context" });
    expect(splitBullet("“We chose Sarvam for the speech quality.”")).toEqual({ body: "“We chose Sarvam for the speech quality.”" });
    expect(splitBullet("Works after hours")).toEqual({ title: "Works after hours" });
  });

  it("puts the new promise in the hero and every section of the analysis into the folds, in its order", () => {
    const { ok, rejected, out } = render();
    expect(rejected).toEqual([]);
    expect(out).toContain("Your reps only talk to ready leads");
    expect(out).toContain("Voice agents qualify every enquiry in the caller&apos;s language".replace("&apos;", "'"));
    expect(out).toMatch(/href="https:\/\/x\.test\/build"[^>]*>Start qualifying leads</);
    expect(out).toMatch(/href="https:\/\/x\.test\/contact-us"[^>]*>Talk to sales</);
    const order = ["Cold leads drain your team", "Qualify on what matters", "Your brand stays safe", "Questions buyers ask"].map((h) => out.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const t of ["Leads cool before anyone calls back.", "Calls the moment a form comes in", "Budget", "<strong>Which languages?</strong><span> Hindi, English and more.</span>"]) expect(out).toContain(t);
    // None of the old folds' words are left, and replaced folds show no "Removed" marker.
    for (const old of ["From interest to action", "The agent asks about budget.", "Other use cases", "Collections and renewals."]) expect(out).not.toContain(old);
    expect(out).not.toContain("Removed in this version: “From interest to action”");
    expect(ok.filter((c) => c.op === "add_section")).toHaveLength(4);
  });

  it("removes the folds the plan cuts, with a marker for reviewers", () => {
    const { out } = render([{ section: "S3", decision: "cut" }]);
    expect(out).not.toMatch(/<h2[^>]*>Other use cases/);
    expect(out).not.toContain("Collections and renewals.");
    expect(out).toContain("Removed in this version: “Other use cases”");
    expect(out).toContain("Cold leads drain your team");
    expect(out).toContain("Questions buyers ask");
  });

  it("keeps a fold's pictures in place, and an added section borrows none of them", () => {
    const html = `<html><body><h1 data-xp-id="b1">Old hero</h1><p data-xp-id="b2">Old sub</p><a data-xp-id="b3" href="https://x.test/build">Build an agent</a>
<section><h2 data-xp-id="b4">Old fold</h2><p data-xp-id="b5">Old intro</p><div class="art"><img src="a.png"><span>Illustration words</span></div>
<ul><li><svg></svg><p data-xp-id="b6">Card one</p></li><li><svg></svg><p data-xp-id="b7">Card two</p></li><li><svg></svg><p data-xp-id="b8">Card three</p></li></ul></section></body></html>`;
    const { blocks } = extractBlocks(html);
    const r = rebuild();
    const composed = composeFromRebuild({ blocks, rebuild: r, destinations: destinationsOf(blocks, "b3"), primaryCtaId: "b3" });
    const { ok } = validateChanges(composed, blocks, destinationsOf(blocks, "b3"), { html, primaryCtaId: "b3" });
    const out = applyChanges(html, withAddedIds(html, ok));
    // The fold: new headline, body and bullets on the cards; its picture and illustration stay.
    expect(out).toContain("Cold leads drain your team");
    expect(out).toContain("Calls the moment a form comes in");
    expect(out).toContain("Works after hours");
    expect(out).not.toContain("Card three"); // a card with no bullet left goes
    expect(out.match(/a\.png/g)).toHaveLength(1); // added sections don't copy the picture
    expect(out).toContain("Illustration words");
    expect(out).toContain("Qualify on what matters");
  });
});
