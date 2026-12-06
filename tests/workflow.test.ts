import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { armFor } from "@/lib/workflow/assign";
import { contentHash, stableStringify } from "@/lib/hash";
import { checkClaimRules, combineD1 } from "@/lib/workflow/claim-rules";
import { extractBlocks, pageFromBlocks, textToBlocks } from "@/lib/workflow/blocks";
import { applyChanges, validateChanges } from "@/lib/workflow/variant";
import { projectFromChecklist } from "@/lib/workflow/projection";
import { rollup, mergeChecks } from "@/lib/workflow/teardown/rollup";
import { CHECKLIST } from "@/lib/workflow/teardown/checklist";
import { scoreOutcome } from "@/lib/workflow/eval-score";
import { renderArm } from "@/lib/workflow/sandbox";
import { simulateScenario, scenarioFor, SCENARIO_NAMES } from "@/lib/workflow/simulate";
import { analyze, makeDecisionRule } from "@/lib/workflow/stats";

describe("assignment", () => {
  it("is stable per visitor", () => {
    for (let i = 0; i < 100; i++) expect(armFor("exp-1", `v${i}`)).toBe(armFor("exp-1", `v${i}`));
  });
  it("splits ~50/50 over 10k visitors", () => {
    let b = 0;
    for (let i = 0; i < 10_000; i++) if (armFor("3f0a2c1e-0000-4000-8000-000000000000", crypto.randomUUID()) === "B") b++;
    expect(b / 10_000).toBeGreaterThan(0.48);
    expect(b / 10_000).toBeLessThan(0.52);
  });
});

describe("approval hash", () => {
  const base = { baselineSha: "abc", changes: [{ block_id: "b1", op: "rewrite", after: "x" }], decisionRule: { p: 0.95 } };
  it("is independent of key order", () => {
    expect(stableStringify({ a: 1, b: { c: 2, d: 3 } })).toBe(stableStringify({ b: { d: 3, c: 2 }, a: 1 }));
  });
  it("changes when the variant edits or the decision rule change", async () => {
    const h = await contentHash(base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await contentHash({ ...base, changes: [{ block_id: "b1", op: "rewrite", after: "y" }] })).not.toBe(h);
    expect(await contentHash({ ...base, decisionRule: { p: 0.9 } })).not.toBe(h);
    expect(await contentHash({ ...base })).toBe(h);
  });
});

describe("claim rules (D1 rules layer) on the eval fixtures", () => {
  const suite = JSON.parse(readFileSync("evals/claims.json", "utf8"));
  const byId = Object.fromEntries(suite.cases.map((c: { id: string }) => [c.id, c]));
  const run = (id: string) => checkClaimRules(suite.baseline, byId[id].changes);

  it("does not flag plain rewording", () => expect(run("reword").pass).toBe(true));
  it("flags an invented customer count", () => expect(run("new-social-proof").pass).toBe(false));
  it("flags a certification upgrade", () => expect(run("cert-upgrade").hits.some((h) => h.kind === "certification")).toBe(true));
  it("catches the dropped hedge (the model failure case)", () =>
    expect(run("hedge-dropped").hits.some((h) => h.kind === "hedge_removed")).toBe(true));
  it("flags a new superlative", () => expect(run("superlative").pass).toBe(false));
  it("over-flags a harmless number (known rules false positive)", () => expect(run("cta-label").pass).toBe(false));
});

describe("D1 combination", () => {
  it("rules veto everything", () => expect(combineD1(false, true, { p_yes: 0.99 })).toBe("no"));
  it("needs Jev agreement to pass", () => {
    expect(combineD1(true, true, { p_yes: 0.9 })).toBe("yes");
    expect(combineD1(true, true, { p_yes: 0.5 })).toBe("needs_human");
    expect(combineD1(true, true, { p_yes: 0.1 })).toBe("needs_human");
    expect(combineD1(true, true, { p_yes: 0.9, error: "down" })).toBe("needs_human");
  });
  it("LLM no is a no", () => expect(combineD1(true, false, { p_yes: 0.9 })).toBe("no"));
  it("scores outcomes", () => {
    expect(scoreOutcome("no", "yes")).toBe("wrong_approve");
    expect(scoreOutcome("yes", "no")).toBe("wrong_block");
    expect(scoreOutcome("no", "needs_human")).toBe("safe_escalation");
    expect(scoreOutcome("yes", "needs_human", true)).toBe("correct");
  });
});

describe("blocks and variants", () => {
  const html = `<!doctype html><html><head><title>Acme</title><script>alert(1)</script></head><body>
    <header><nav><a href="/pricing">Pricing</a></nav></header>
    <section><h1>Ship onboarding in a day</h1><p onclick="steal()">Acme turns docs into tours.</p>
    <a class="btn" href="/demo">Book a demo</a><a href="javascript:alert(1)">Get started</a></section>
    <section><h2>Proof</h2><p>Trusted by 400 teams.</p></section></body></html>`;

  it("extracts blocks, detects CTAs and strips executable content", () => {
    const { html: tagged, blocks } = extractBlocks(html);
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "paragraph", "cta", "cta", "heading", "paragraph"]);
    expect(tagged).not.toContain("<script");
    expect(tagged).not.toContain("onclick");
    expect(tagged).not.toContain("javascript:");
    // re-extraction keeps ids stable
    expect(extractBlocks(tagged).blocks.map((b) => b.id)).toEqual(blocks.map((b) => b.id));
  });

  it("applies rewrites and moves without touching CTA destinations", () => {
    const { html: tagged, blocks } = extractBlocks(html);
    const cta = blocks.find((b) => b.kind === "cta")!;
    const proofHeading = blocks.find((b) => b.text === "Proof")!;
    const h1 = blocks[0];
    const { ok, rejected } = validateChanges(
      [
        { block_id: cta.id, op: "cta", after: "Get a 15-min walkthrough", rationale: "specific" },
        { block_id: proofHeading.id, op: "move_before", target_block_id: h1.id, rationale: "proof first" },
        { block_id: "nope", op: "rewrite", after: "x", rationale: "bad" },
      ],
      blocks
    );
    expect(rejected).toHaveLength(1);
    const out = applyChanges(tagged, ok);
    const re = extractBlocks(out).blocks;
    const newCta = re.find((b) => b.id === cta.id)!;
    expect(newCta.text).toBe("Get a 15-min walkthrough");
    expect(newCta.href).toBe("/demo");
    expect(re[0].text).toBe("Proof"); // proof section moved first
  });

  it("text input becomes a page with a CTA", () => {
    const page = pageFromBlocks(textToBlocks("# Title\nBody copy\n[Book a demo](https://x.test/demo)"), { title: "T" });
    const { blocks } = extractBlocks(page);
    expect(blocks.find((b) => b.kind === "cta")?.href).toBe("https://x.test/demo");
  });

  it("adding a button to a text page gives it a unique id and one CTA block", async () => {
    const { addCtaToBaseline } = await import("@/lib/workflow/add-cta");
    const page = pageFromBlocks(textToBlocks("# Acme\nAcme turns docs into tours.\nTrusted by 400 teams."), { title: "T" });
    const { html: tagged } = extractBlocks(page);
    const added = await addCtaToBaseline(tagged, "Start free trial");
    const ids = added.blocks.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(added.blocks.filter((b) => b.kind === "cta").map((b) => b.id)).toEqual([added.ctaId]);
    expect((added.html.match(new RegExp(`data-xp-id="${added.ctaId}"`, "g")) ?? []).length).toBe(1);
  });

  it("treats short action lines in text files as buttons", () => {
    const blocks = textToBlocks("# Acme\nSome copy here.\nBook a demo →");
    expect(blocks.at(-1)).toMatchObject({ kind: "cta", text: "Book a demo" });
  });

  it("injects the tracker with a nonce only when tracking", () => {
    const { html: tagged, blocks } = extractBlocks(html);
    const cta = blocks.find((b) => b.kind === "cta")!;
    const tracked = renderArm({ html: tagged, experimentId: "e1", primaryCtaId: cta.id, arm: "B", track: true, nonce: "n0nce" });
    expect(tracked).toContain('nonce="n0nce"');
    expect(tracked).toContain("/api/x/");
    const preview = renderArm({ html: tagged, experimentId: "e1", primaryCtaId: null, arm: "A", track: false });
    expect(preview).not.toContain("<script");
  });
});

describe("projection", () => {
  const scored = (score: 0 | 1 | 2) => rollup(mergeChecks(CHECKLIST.map((c) => ({ id: c.id, score, na_reason: "", details: "", solution: "" }))));
  it("maps checklist gains to a bounded, labelled range", () => {
    const p = projectFromChecklist(scored(1), scored(2), 0.05);
    expect(p.label).toBe("Projection, not evidence");
    expect(p.delta_pts).toBe(50);
    expect(p.relative_lift.mid).toBeCloseTo(0.3, 5);
    expect(p.relative_lift.low).toBeLessThan(p.relative_lift.mid);
    expect(projectFromChecklist(scored(0), scored(2), 0.05).relative_lift.high).toBeLessThanOrEqual(0.5);
  });
});

describe("synthetic scenarios", () => {
  // Minimal fake of the supabase-js calls simulateScenario makes.
  function fakeDb() {
    const tables: Record<string, Array<Record<string, unknown>>> = { assignments: [], events: [] };
    const chain = { eq: () => chain };
    return {
      tables,
      from(t: string) {
        return {
          delete: () => chain,
          insert: async (rows: Array<Record<string, unknown>>) => {
            tables[t].push(...rows);
            return { error: null };
          },
        };
      },
    };
  }
  const count = (rows: Array<Record<string, unknown>>, arm: string, type: string) =>
    rows.filter((r) => r.arm === arm && r.type === type).length;

  // The demos are generated from the experiment's test plan, so check them
  // under the default plan and a few others.
  const plans = [
    {},
    { planned_visitors: 4000 },
    { baseline_rate: 0.05, planned_visitors: 7560 },
    { baseline_rate: 0.01, planned_visitors: 2000 },
    { baseline_rate: 0.03, planned_visitors: 20000 },
  ];
  for (const plan of plans) {
    for (const name of SCENARIO_NAMES.filter((n) => n !== "estimate")) {
      it(`"${name}" produces its expected verdict under plan ${JSON.stringify(plan)}, all rows labelled synthetic`, async () => {
        const rule = makeDecisionRule({ metric: "m", conversion_event: "e", plan });
        const s = scenarioFor(name, rule);
        expect(s.label).toMatch(/^SIMULATED: /);
        expect(s.visitors).toBe(rule.n_min_per_arm * 2);
        for (let i = 0; i < 10; i++) {
          const db = fakeDb();
          await simulateScenario(db as never, crypto.randomUUID(), name, rule);
          const ev = db.tables.events;
          expect(ev.every((r) => r.source === "synthetic" && r.scenario === name)).toBe(true);
          const A = { exposures: count(ev, "A", "exposure"), conversions: count(ev, "A", "conversion") };
          const B = { exposures: count(ev, "B", "exposure"), conversions: count(ev, "B", "conversion") };
          // Each page gets the planned number of visitors, as the decision rule needs.
          expect(Math.min(A.exposures, B.exposures)).toBe(rule.n_min_per_arm);
          expect(analyze(A, B, rule).verdict).toBe(s.expect);
        }
      });
    }
  }

  it('"if our estimate is right" rolls clicks by chance at the estimated rates, and returns the run in visitor order', async () => {
    const rule = makeDecisionRule({ metric: "m", conversion_event: "e" });
    expect(scenarioFor("estimate", rule).label).toBe("SIMULATED: if our estimate is right");
    const db = fakeDb();
    const r = await simulateScenario(db as never, crypto.randomUUID(), "estimate", rule, { estimateLift: 0.5 });
    expect(r.label).toMatch(/^SIMULATED: if our estimate is right \(B \+50%/);
    expect(r.true_rate.B).toBeCloseTo(rule.baseline_rate * 1.5, 6);
    const ev = db.tables.events;
    expect(ev.every((x) => x.source === "synthetic" && x.scenario === "estimate")).toBe(true);
    // The trace is the same run: one letter per visitor (a/A Before, b/B After v1; capital = clicked).
    expect(r.trace).toMatch(/^[aAbB]+$/);
    expect(r.trace.length).toBe(count(ev, "A", "exposure") + count(ev, "B", "exposure"));
    expect([...r.trace].filter((c) => c === "A").length).toBe(count(ev, "A", "conversion"));
    expect([...r.trace].filter((c) => c === "B").length).toBe(count(ev, "B", "conversion"));
    // Rolled by chance: two runs differ.
    const db2 = fakeDb();
    const r2 = await simulateScenario(db2 as never, crypto.randomUUID(), "estimate", rule, { estimateLift: 0.5 });
    expect(r2.trace === r.trace && count(db2.tables.events, "B", "conversion") === count(ev, "B", "conversion")).toBe(false);
  });

});

describe("improvement length caps", () => {
  it("trims long model text instead of rejecting it", async () => {
    const { clampWords } = await import("@/lib/workflow/schemas");
    expect(clampWords("Short title", 8)).toBe("Short title");
    const long = "Rewrite the hero headline to lead with the measurable onboarding outcome the page already claims, then move the customer proof directly beneath it so founders see evidence before scrolling.";
    const out = clampWords(long, 20);
    expect(out.split(/\s+/).length).toBeLessThanOrEqual(20);
    expect(out.endsWith("…")).toBe(true);
    // stops at a sentence end when that keeps at least half the allowance…
    expect(clampWords("Lead with proof. Then add the CTA under it and repeat it at the bottom of the page for scanners.", 6)).toBe("Lead with proof.");
    // …otherwise cuts at the word limit
    expect(clampWords("Lead with proof. Then add the CTA under it and repeat it at the bottom of the page for scanners.", 10)).toBe("Lead with proof. Then add the CTA under it and…");
  });
});

describe("variant edit parsing", () => {
  it("accepts the field names gpt-oss uses", async () => {
    const { VariantSchema } = await import("@/lib/workflow/schemas");
    const v = VariantSchema.parse({
      changes: [
        { block_id: "[b3]", op: "replace", new_text: "New headline", reason: "clearer" },
        { id: "b7", operation: "relabel", replacement: "Hear it call a lead", rationale: "outcome CTA" },
        { block_id: "b40", op: "move", target: "b15", rationale: "proof first" },
      ],
      summary: "s",
    });
    expect(v.changes).toEqual([
      { block_id: "b3", op: "rewrite", after: "New headline", target_block_id: undefined, rationale: "clearer" },
      { block_id: "b7", op: "cta", after: "Hear it call a lead", target_block_id: undefined, rationale: "outcome CTA" },
      { block_id: "b40", op: "move_before", after: undefined, target_block_id: "b15", rationale: "proof first" },
    ]);
  });
});
