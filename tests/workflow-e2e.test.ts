import { beforeAll, describe, expect, it, vi } from "vitest";

// Drives real experiments through the real workflow steps (assess → generate →
// verify) on an in-memory database, with only the model and page fetches
// mocked. Proves the merged system prompt and the rebuild keep everything that
// already worked: the teardown's shape, the totals, the A/B variant and its
// checks, and the stop at awaiting_approval, and that a failing rebuild never
// stops an experiment.
process.env.LOCAL_DB_DIR = "memory://";
process.env.JEV_MODE = "mock";
process.env.GROQ_API_KEY = "test";

type Call = { system: string; user: string; maxTokens?: number; reasoningEffort?: string };
const calls: Call[] = [];
const behaviour = { rebuildFails: false, repairFails: false, withPlan: false, followupFails: false };

vi.mock("@/lib/llm", () => ({
  jsonCall: vi.fn(async (opts: Call & { schema: { parse: (x: unknown) => unknown } }) => {
    calls.push({ system: opts.system, user: opts.user, maxTokens: opts.maxTokens, reasoningEffort: opts.reasoningEffort });
    const u = opts.user;
    let data: unknown;
    if (u.startsWith("task: teardown (Pass A)")) {
      data = {
        buyer_hypothesis: { source: "messaging_data", motivation: "Call every lead fast (N01)", value: "Indian languages (N05)", anxiety: "Sounding robotic" },
        rows: ["UVP", "Motivation", "Value", "Anxiety", "CTA"].map((e) => ({ element: e, sub_type: "", buyer_needs: "need", page_says: "Not on page", gap: `gap in ${e}` })),
      };
    } else if (u.startsWith("task: teardown (Pass B)")) {
      const slots = ["Navigation", "Hero", "Motivation-matching section", "Value-demonstration section", "Skepticism-addressing section", "Climax section", "Additional objections (FAQ)", "Final CTA repeated"];
      data = { sections_in_order: ["Hero"], rows: slots.map((slot) => ({ slot, status: "partial", section: "Hero", proof: "none", issue: "no proof" })), ordering_note: "" };
    } else if (u.startsWith("task: teardown (Pass C checklist batch)") || u.startsWith("task: teardown (re-score")) {
      const ids = [...u.matchAll(/^(\d\.\d) \[/gm)].map((m) => m[1]);
      data = { checks: ids.map((id) => ({ id, score: 1, na_reason: "", details: "evidence", solution: "fix" })) };
    } else if (u.startsWith("task: teardown (synthesis)")) {
      data = {
        snapshot: "The page undersells language coverage.",
        assumptions: ["Buyer data from the voice-of-customer research."],
        top_fixes: [{ rank: 1, problem: "Hero hides the outcome", fix: "Lead with calling every lead", draft_copy: "", checks: ["1.1"], pillar: "Value" }],
        hypothesis: "If we lead with calling every lead, demo bookings will increase because buyers lose leads to slow first calls (N01).",
      };
    } else if (u.startsWith("task: rebuild (C")) {
      if (behaviour.rebuildFails) throw new Error("provider overloaded");
      data = {
        summary: "A page for real-estate sales teams. A proposal, not tested.",
        audience: "Sales heads at Indian developers and brokers",
        hypothesis: "If we lead with booked site visits for real-estate teams, then next-step clicks will increase because buyers judge AI on site visits (IN-RE-04).",
        cta_plan: { lead: "sales", platform_label: "Build your site-visit agent", sales_label: "Talk to our real-estate team", placement: "Sales button in the hero and after the site-visit section" },
        sections: [
          { name: "Hero", copy: "Headline: Turn every property enquiry into a booked site visit\nSubhead: Voice agents that qualify on budget, BHK and locality\nCTA: Talk to our real-estate team | Build your site-visit agent", notes: "IN-RE-04" },
          { name: "Motivation", copy: "Headline: No more leads lost after the campaign spike\nBody: Every enquiry gets a call.", notes: "IN-RE-01" },
          { name: "Value", copy: "Headline: Qualify on what matters\nBullets: Budget; BHK; Locality; Timeline", notes: "IN-RE-02" },
        ],
        hero: { headline: "Turn every property enquiry into a booked site visit", subhead: "Voice agents that qualify on budget, BHK and locality", score: 44 },
        hero_alternatives: [],
        after_click: "",
        open_flags: [],
      };
    } else if (u.startsWith("task: rebuild")) {
      if (behaviour.rebuildFails) throw new Error("provider overloaded");
      data = {
        audience: "Business buyers in any industry",
        hypothesis: "If we lead with calling every lead in their language for business buyers, then next-step clicks will increase because leads go cold before a callback (N01).",
        cta_plan: { lead: "sales", platform_label: "Build your agent", sales_label: "Talk to sales", placement: "Talk to sales beside the hero's button" },
        summary: "Speaks to the growth lead; leads with every lead called in their language.",
        sections: [
          { name: "Hero", copy: { headline: "Call every lead in their own language", subhead: "AI agents for Indian lending teams", cta: "See which leads are ready" }, notes: "N01, N05" },
          { name: "Motivation", copy: "Headline: No more leads going cold\nBody: Every enquiry gets a call while the buyer still cares. Price starts at ₹3/min.\nBullets:\n- Calls in Hindi and English\n- The best agent in India", notes: "IN-LEN-15" },
          { name: "Anxiety", copy: "Headline: Your brand stays safe\nBody: Replies in under 500ms [NEEDS PROOF: latency figure] and every call is recorded.", notes: "N07" },
          { name: "FAQ", copy: "Headline: Questions buyers ask\nBody:\nQ: Which languages does it speak?\nA: Hindi, English and regional languages.", notes: "" },
        ],
        hero: { headline: "Call every lead in their own language at 99.9% accuracy", subhead: "Your agent calls every new enquiry in under 60 seconds, in Hindi or English.", score: 42 },
        hero_alternatives: [{ headline: "Stop losing leads after 7pm", subhead: "", score: 38, hypothesis: "Pain beats desire for this buyer" }],
        after_click: "The demo form should promise a call in the buyer's language.",
        open_flags: ["[NEEDS PROOF: latency figure]"],
        ...(behaviour.withPlan
          ? {
              page_plan: [
                { section: "S1", job_today: "hero", decision: "rewrite", new_job: "hero for business buyers" },
                { section: "S2", job_today: "how it works", decision: "rewrite", new_job: "value" },
                { section: "S3", job_today: "contact", decision: "cut", note: "the hero carries the sales button" },
              ],
              additions: [{ slot: "FAQ", layout_from: "S2", after: "S2" }],
            }
          : {}),
      };
    } else if (u.startsWith("task: finish copy")) {
      // The finishing pass: here it keeps each section's words, with every bullet as a card title.
      const sections = u
        .split(/^SECTION /m)
        .slice(1)
        .map((part, id) => ({
          id,
          headline: part.match(/^headline: (.*)$/m)?.[1] ?? "",
          body: part.match(/^body: (.*)$/m)?.[1] ?? "",
          cards: [...part.matchAll(/^- (.*)$/gm)].filter((m) => m[1] !== "(none)").map((m) => ({ title: m[1], description: "" })),
        }));
      data = { sections };
    } else if (u.startsWith("task: ab_variant (repair)")) {
      if (behaviour.repairFails) throw new Error("repair unavailable");
      const ids = [...u.matchAll(/^\[(b\d+)\] (\w+):/gm)].map((m) => ({ block_id: m[1], op: m[2] }));
      data = { repairs: ids.map((x) => ({ ...x, after: "Accuracy you can check on every regional call" })) };
    } else if (u.startsWith("task: ab_variant (C preview)")) {
      const page = u.slice(u.indexOf("PAGE BLOCKS"));
      const heads = [...page.matchAll(/^\[(b\d+)\] heading/gm)].map((m) => m[1]);
      data = {
        changes: [
          { block_id: heads[0], op: "rewrite", after: "Turn every property enquiry into a booked site visit", rationale: "IN-RE-04" },
          { block_id: heads[1], op: "visual_note", after: "A site-visit booking on a calendar", rationale: "show the outcome" },
        ],
        summary: "Version C on the page.",
      };
    } else if (u.startsWith("task: ab_variant") && u.includes("These plan items were skipped")) {
      // The follow-up for the plan items the first pass skipped: a cut and an added FAQ.
      if (behaviour.followupFails) throw new Error("provider overloaded");
      const plan = u.slice(u.indexOf("PAGE PLAN FOR"), u.indexOf("PAGE BLOCKS"));
      const cut = plan.match(/^S\d+ \[(b\d+)\] .*: CUT/m)![1];
      const add = plan.match(/^ADD "FAQ" after S\d+ \[(b\d+)\], layout from S\d+ \[(b\d+)\]/m)!;
      data = {
        changes: [
          { block_id: cut, op: "remove_section", rationale: "plan: cut" },
          { block_id: add[1], op: "add_section", target_block_id: add[2], after: "Questions buyers ask", body: "Short answers on languages and your CRM.", bullets: ["Which languages does it speak?", "Is it the best in India?"], rationale: "plan: FAQ" },
        ],
        summary: "Filled the gaps.",
      };
    } else if (u.startsWith("task: ab_variant") && u.includes("carry version B into this page")) {
      // The full rework: every section, an added sales button, a pending claim,
      // and one edit the claims check must reject (an invented figure).
      const page = u.slice(u.indexOf("PAGE BLOCKS"));
      const heads = [...page.matchAll(/^\[(b\d+)\] heading/gm)].map((m) => m[1]);
      const paras = [...page.matchAll(/^\[(b\d+)\] paragraph/gm)].map((m) => m[1]);
      const build = page.match(/^\[(b\d+)\] cta -> https:\/\/example\.com\/build/m)![1];
      data = {
        changes: [
          { block_id: heads[0], op: "rewrite", after: "Call every lead while they still care, in their own language", rationale: "Hero: N01, N05" },
          { block_id: paras[0], op: "rewrite", after: "Your agent calls every new enquiry quickly, in Hindi or English.", pending_after: "Your agent calls every new enquiry in under 60 seconds, in Hindi or English.", pending_claim: "calls within 60 seconds", rationale: "N01" },
          { block_id: build, op: "cta", after: "Build your agent", rationale: "platform CTA" },
          { block_id: build, op: "add_cta", destination: "sales", after: "Talk to sales", rationale: "decision-makers want a conversation first" },
          { block_id: heads[1], op: "rewrite", after: "99.9% accuracy on every regional call", rationale: "proof" },
          { block_id: heads[2], op: "rewrite", after: page.match(new RegExp(`^\\[${heads[2]}\\] heading h\\d: (.*)$`, "m"))![1], rationale: "no change" },
          { block_id: heads[1], op: "visual_note", after: "Agent and lead talking in Hinglish, qualified fields ticked", rationale: "show the language claim" },
        ],
        summary: "Version B carried into every section.",
      };
    } else if (u.startsWith("task: ab_variant")) {
      const id = u.match(/^\[(b\d+)\] heading/m)![1];
      data = { changes: [{ block_id: id, op: "rewrite", after: "Qualify every lead in their own language", rationale: "N05" }], summary: "Lead with language." };
    } else if (u.includes('Return JSON: {"supported"')) {
      data = { supported: true, unsupported: [] };
    } else {
      throw new Error(`unexpected model call: ${u.slice(0, 80)}`);
    }
    return { data: opts.schema.parse(data), usage: { model: "test:model", ms: 1 } };
  }),
}));
vi.mock("@/lib/workflow/teardown/pages", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  inspectPage: vi.fn(async (url: string, role: string) => ({ ok: false, url, role, status: "not fetched in tests", forms: [], behind_login: false })),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
beforeAll(async () => {
  const { localClient } = await import("@/lib/local-db");
  db = localClient();
}, 60_000);

/** An experiment in the state the answers step leaves it: ready to assess. */
async function newExperiment(voc: Record<string, unknown> = { choice: "connected", label: "Connected voice-of-customer analysis" }) {
  const { extractBlocks, pageFromBlocks, textToBlocks } = await import("@/lib/workflow/blocks");
  const { html, blocks } = extractBlocks(
    pageFromBlocks(textToBlocks("# Qualify every lead\nOur AI agents call every lead in Indian languages.\n[Book a demo](https://example.com/demo)"), { title: "LQ" })
  );
  const cta = blocks.find((b) => b.kind === "cta")!;
  const { data: exp, error } = await db
    .from("experiments")
    .insert({
      input_kind: "text",
      title: "LQ",
      status: "assessing",
      pending_step: "assess",
      icp_id: "growth-lending",
      intended_action: 'Click "Book a demo"',
      primary_cta_id: cta.id,
      teardown_request: { company_context: "Voice agents", voc },
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  await db.from("page_snapshots").insert({ experiment_id: exp.id, html, blocks, sha256: "s".repeat(64), source_note: "pasted" });
  return exp.id as string;
}

async function runUntilIdle(id: string) {
  const { advanceOnce } = await import("@/lib/workflow/steps");
  for (let i = 0; i < 10 && (await advanceOnce(id)); i++);
  const { data } = await db.from("experiments").select("*").eq("id", id).single();
  return data;
}

describe("the workflow with the merged system prompt", () => {
  it("runs teardown → rebuild → A/B variant → checks, and stops for approval", async () => {
    calls.length = 0;
    const id = await newExperiment();
    const exp = await runUntilIdle(id);
    expect(exp.error).toBeNull();
    expect(exp.status).toBe("awaiting_approval");

    // The teardown keeps its shape and code-computed totals.
    const t = exp.assessment;
    expect(t.version).toBe(1);
    expect(t.pass_a.rows).toHaveLength(5);
    expect(t.checks).toHaveLength(30);
    expect(t.rollup.overall.possible).toBeGreaterThan(0);
    expect(t.chosen_fix.rank).toBe(1);
    expect(t.hypothesis).toContain("If we lead with calling every lead");
    expect(t.synthesis.outline).toEqual([]); // the rebuild replaces it

    // Phase 2: the rebuilt page, with the unflagged ₹3/min caught automatically
    // and the flagged latency figure left to the model's own flag.
    expect(t.rebuild.status).toBe("ok");
    expect(t.rebuild.hero.score).toBe(42);
    expect(t.rebuild.sections[0].copy).toContain("Headline: Call every lead in their own language");
    expect(t.rebuild.auto_flags).toEqual(
      expect.arrayContaining([
        '[CHECK: "Stop losing leads after 7pm" (Hero alternative 1) has a number that is not on the current page: confirm it or remove it]',
        '[CHECK: "Price starts at ₹3/min." (Motivation) has a number that is not on the current page: confirm it or remove it]',
      ])
    );

    // The A/B variant was written, checked and saved as before.
    const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
    expect(rev.changes[0].after).toBe("Qualify every lead in their own language");
    expect(rev.claim_check.final).toBe("needs_human"); // Jev mock = uncertain, as before
    expect(rev.functional_check.passed).toBe(true);

    // One system prompt for every agent call, identical and cacheable; the task is in the user message.
    const { buildSystemPrompt } = await import("@/lib/workflow/prompt");
    const agent = calls.filter((c) => c.user.startsWith("task: "));
    expect(agent.map((c) => c.user.split("\n")[0])).toEqual(
      expect.arrayContaining(["task: teardown (Pass A)", "task: teardown (Pass B)", "task: teardown (synthesis)", "task: rebuild (B, all industries)", "task: ab_variant"])
    );
    for (const c of agent) expect(c.system).toBe(buildSystemPrompt(null));
    // Only the rebuild gets more room and more thinking.
    const rebuild = agent.find((c) => c.user.startsWith("task: rebuild"))!;
    expect(rebuild).toMatchObject({ maxTokens: 16_000, reasoningEffort: "medium" });
    expect(agent.filter((c) => c !== rebuild).every((c) => c.reasoningEffort === undefined)).toBe(true);
    // The claims judge keeps its own separate prompt.
    expect(calls.find((c) => c.user.includes('Return JSON: {"supported"'))!.system).toMatch(/^You are a strict claims reviewer/);

    // The Markdown export carries the rebuilt page.
    const { teardownMarkdown } = await import("@/lib/workflow/teardown/markdown");
    const md = teardownMarkdown(t);
    expect(md).toContain("## 10. Rebuilt page");
    expect(md).not.toContain("## 8. Recommended page outline");
  }, 60_000);

  it("never lets a failed rebuild stop the experiment, and can retry it later", async () => {
    behaviour.rebuildFails = true;
    const id = await newExperiment();
    const exp = await runUntilIdle(id);
    behaviour.rebuildFails = false;
    expect(exp.status).toBe("awaiting_approval");
    expect(exp.assessment.rebuild).toMatchObject({ status: "failed", error: "provider overloaded" });
    expect(exp.current_revision_id).toBeTruthy();

    const { rebuildExperiment } = await import("@/lib/workflow/steps");
    const r = await rebuildExperiment(db, id);
    expect(r?.status).toBe("ok");
    const { data: after } = await db.from("experiments").select("*").eq("id", id).single();
    expect(after.assessment.rebuild.status).toBe("ok");
    // Nothing else moved.
    expect(after.status).toBe("awaiting_approval");
    expect(after.current_revision_id).toBe(exp.current_revision_id);
    expect(after.assessment.checks).toEqual(exp.assessment.checks);
  }, 60_000);

  it("runs without the voice of customer when the user skips it", async () => {
    calls.length = 0;
    const id = await newExperiment({ choice: "none", label: "Skipped" });
    const exp = await runUntilIdle(id);
    expect(exp.status).toBe("awaiting_approval");
    const sys = calls.find((c) => c.user.startsWith("task: rebuild"))!.system;
    expect(sys).toContain("Not supplied for this run");
    const { VOC_PROMPT } = await import("@/lib/workflow/teardown/voc-prompt");
    expect(sys).not.toContain(VOC_PROMPT);
  }, 60_000);

  it("lets the test plan change before approval, and makes the old approval useless", async () => {
    const id = await newExperiment();
    const exp = await runUntilIdle(id);
    expect(exp.status).toBe("awaiting_approval");
    // Default plan: ~2,000 visitors a month, 2% clicking, decide after 2,000 visitors.
    expect(exp.decision_rule.plan).toEqual({ monthly_visitors: 2000, planned_visitors: 2000, baseline_rate: 0.02 });
    expect(exp.decision_rule.n_min_per_arm).toBe(1000);
    const { data: before } = await db.from("variant_revisions").select("content_hash").eq("id", exp.current_revision_id).single();

    const plan = await import("@/app/api/experiments/[id]/plan/route");
    const call = (body: unknown) =>
      plan.POST(new Request("http://t/plan", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    const res = await call({ monthly_visitors: 3000, planned_visitors: 6000, baseline_rate: 0.03 });
    expect(res.status).toBe(200);
    const { data: after } = await db.from("experiments").select("decision_rule").eq("id", id).single();
    expect(after.decision_rule.n_min_per_arm).toBe(3000);
    expect(after.decision_rule.metric).toBe(exp.decision_rule.metric);
    const { data: rev } = await db.from("variant_revisions").select("content_hash").eq("id", exp.current_revision_id).single();
    expect(rev.content_hash).not.toBe(before.content_hash);

    // Approving what was shown before the plan changed is refused; the new plan's hash works.
    const decision = await import("@/app/api/experiments/[id]/decision/route");
    const decide = (content_hash: string) =>
      decision.POST(new Request("http://t/d", { method: "POST", body: JSON.stringify({ action: "approve", content_hash }) }), { params: Promise.resolve({ id }) });
    expect((await decide(before.content_hash)).status).toBe(409);
    expect((await decide(rev.content_hash)).status).toBe(200);
    const { data: active } = await db.from("experiments").select("status").eq("id", id).single();
    expect(active.status).toBe("active");

    // Once approved, the plan is locked.
    expect((await call({ monthly_visitors: 2000, planned_visitors: 2000, baseline_rate: 0.02 })).status).toBe(409);
  }, 60_000);
});

/** A new-style experiment: an industry for version C, and a page with both next steps. */
async function newTwoVersionExperiment() {
  const { extractBlocks, pageFromBlocks, textToBlocks } = await import("@/lib/workflow/blocks");
  const { html, blocks } = extractBlocks(
    pageFromBlocks(
      textToBlocks(
        "# Automate lead qualification\nOur AI agents call every lead in Indian languages.\n[Build an agent](https://example.com/build)\n## From interest to action\nThe agent asks about budget and timeline.\n## Talk to us\n[Contact us](https://example.com/contact-us)"
      ),
      { title: "LQ" }
    )
  );
  const cta = blocks.find((b) => b.kind === "cta" && b.text === "Build an agent")!;
  const { data: exp, error } = await db
    .from("experiments")
    .insert({
      input_kind: "text",
      title: "LQ two versions",
      status: "assessing",
      pending_step: "assess",
      icp_id: "growth-real-estate",
      intended_action: 'Click "Build an agent"',
      primary_cta_id: cta.id,
      teardown_request: { company_context: "Voice agents", voc: { choice: "connected", label: "x" }, industry: "growth-real-estate" },
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  await db.from("page_snapshots").insert({ experiment_id: exp.id, html, blocks, sha256: "t".repeat(64), source_note: "pasted" });
  return exp.id as string;
}

describe("versions B and C, the full rework, and the two next steps", () => {
  it("writes B (all industries) and C (one industry), carries B into every section, and stops for approval", async () => {
    calls.length = 0;
    const id = await newTwoVersionExperiment();
    const exp = await runUntilIdle(id);
    expect(exp.error).toBeNull();
    expect(exp.status).toBe("awaiting_approval");
    const t = exp.assessment;

    // Two rebuilds, labelled; B's hypothesis is the one tested.
    expect(t.rebuild).toMatchObject({ status: "ok", version: "B", cta_plan: { lead: "sales" } });
    expect(t.rebuild_industry).toMatchObject({ status: "ok", version: "C", industry: { id: "growth-real-estate" } });
    expect(t.hypothesis).toBe(t.rebuild.hypothesis);
    const tasks = calls.map((c) => c.user.split("\n")[0]);
    expect(tasks).toContain("task: rebuild (B, all industries)");
    expect(tasks.some((x) => /^task: rebuild \(C, .*real estate/i.test(x))).toBe(true);
    // The teardown and B are for the business buyer in any industry; C gets the industry.
    const bCall = calls.find((c) => c.user.startsWith("task: rebuild (B"))!;
    expect(bCall.user).toContain("Business buyer, any industry");
    expect(bCall.user).toContain("platform (build an agent): https://example.com/build");
    expect(bCall.user).toContain("sales (talk to sales): https://example.com/contact-us");
    // C was scored for the simulated month (a projection).
    expect(t.rebuild_industry.projection?.label).toBe("Projection, not evidence");

    // A click on either next step is the conversion, fixed before approval.
    expect(exp.decision_rule.conversion_targets).toEqual({ platform: "https://example.com/build", sales: "https://example.com/contact-us" });

    // The variant: the analysis's page carried onto the live page by code, fold by fold.
    const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
    const html = rev.variant_html as string;
    // The hero takes the new promise and the planned buttons.
    const add = rev.changes.find((c: { op: string }) => c.op === "add_cta");
    expect(add).toMatchObject({ destination: "sales", href: "https://example.com/contact-us", after: "Talk to sales" });
    expect(add.added_id).toMatch(/^b\d+$/);
    expect(html).toContain(`data-xp-id="${add.added_id}"`);
    expect(html).toMatch(/href="https:\/\/example\.com\/contact-us"[^>]*>Talk to sales</);
    expect(html).toMatch(/href="https:\/\/example\.com\/build"[^>]*>Build your agent</);
    // The hero's claims the page doesn't back: safe wording live, the claim pending the reviewer.
    const pend = rev.changes.filter((c: { pending_after?: string }) => c.pending_after);
    expect(pend.map((c: { pending_after: string }) => c.pending_after)).toEqual([
      "Call every lead in their own language at 99.9% accuracy",
      "Your agent calls every new enquiry in under 60 seconds, in Hindi or English.",
    ]);
    expect(html).toContain("Accuracy you can check on every regional call");
    expect(html).not.toContain("99.9%");
    expect(html).not.toContain("under 60 seconds");
    // Every other fold carries the next section of the analysis, in its order; what's left comes after the last fold.
    const sections = rev.changes.filter((c: { op: string }) => c.op === "add_section");
    expect(sections.map((c: { after: string }) => c.after).sort()).toEqual(["No more leads going cold", "Questions buyers ask", "Your brand stays safe"]);
    expect(html.indexOf("No more leads going cold")).toBeLessThan(html.indexOf("Your brand stays safe"));
    expect(html.indexOf("Your brand stays safe")).toBeLessThan(html.indexOf("Questions buyers ask"));
    expect(html).toContain("Every enquiry gets a call while the buyer still cares.");
    expect(html).toContain("Calls in Hindi and English");
    expect(html).toContain("<strong>Which languages does it speak?</strong><span> Hindi, English and regional languages.</span>");
    // The old words of replaced folds are gone, and so are claims the page doesn't back.
    expect(html).not.toContain("From interest to action");
    expect(html).not.toContain("The agent asks about budget and timeline.");
    expect(html).not.toContain("₹3");
    expect(html).not.toContain("500ms");
    expect(html).not.toContain("best agent in India");
    expect(html).not.toContain("NEEDS PROOF");
    expect(rev.claim_check.rules.pass).toBe(true);
    // Each section's words were finished by the rebuild method, for this version's reader, before going on the page.
    const finish = calls.filter((c) => c.user.startsWith("task: finish copy"));
    expect(finish.length).toBe(2); // B and C
    expect(finish[0].user).toContain("<rebuild_steps> and <feature_sections>");
    expect(finish[0].user).toContain("second person");
    expect(finish.some((c) => c.user.includes("for: Business buyers in any industry"))).toBe(true);
    expect(finish.some((c) => c.user.includes("for: Sales heads at Indian developers and brokers"))).toBe(true);
    expect(finish[0].reasoningEffort).toBe("medium");
    // No model wrote B or C edit by edit: the pages came from the analyses.
    expect(calls.filter((c) => c.user.startsWith("task: ab_variant\n"))).toHaveLength(0);
    expect(calls.filter((c) => c.user.startsWith("task: ab_variant (C preview)"))).toHaveLength(0);
    const { data: snapRow } = await db.from("page_snapshots").select("html").eq("experiment_id", id).single();
    expect(html).not.toBe(snapRow.html);

    // Version C carried onto the live page the same way, from its own analysis.
    const c = (await db.from("experiments").select("assessment").eq("id", id).single()).data.assessment.rebuild_industry;
    expect(c.page.changes.find((x: { op: string }) => x.op === "rewrite").after).toBe("Turn every property enquiry into a booked site visit");
    expect(
      c.page.changes.filter((x: { op: string }) => x.op === "add_section").map((x: { after: string; bullets?: string[] }) => [x.after, x.bullets])
    ).toEqual([
      ["No more leads lost after the campaign spike", []],
      ["Qualify on what matters", ["Budget", "BHK", "Locality", "Timeline"]],
    ]);
    const preview = await import("@/app/api/experiments/[id]/preview/route");
    const cRes = await preview.GET(new Request(`http://t/p?arm=C`), { params: Promise.resolve({ id }) });
    const cHtml = await cRes.text();
    expect(cHtml).toContain("Turn every property enquiry into a booked site visit");
    expect(cHtml).toContain("Qualify on what matters");
    expect(cHtml).toContain("After v2");
    // Previews can scroll together: only their own nonce'd script runs.
    const nonce = cRes.headers.get("content-security-policy")!.match(/'nonce-([a-z0-9]+)'/)![1];
    expect(cHtml).toContain(`<script nonce="${nonce}">`);
    expect(cHtml).toContain('xp:"scroll"');
    expect(cHtml).toContain("data-xp-highlight");
    expect(rev.functional_check.passed).toBe(true);

    // Every agent call shares one system prompt.
    const { buildSystemPrompt } = await import("@/lib/workflow/prompt");
    for (const c of calls.filter((c) => c.user.startsWith("task: "))) expect(c.system).toBe(buildSystemPrompt(null));
  }, 90_000);

  it("Confirm / Remove a pending claim re-renders and re-fingerprints B; the old approval no longer counts", async () => {
    const id = await newTwoVersionExperiment();
    const exp = await runUntilIdle(id);
    const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
    const index = rev.changes.findIndex((c: { pending_after?: string }) => c.pending_after?.includes("under 60 seconds"));
    expect(index).toBeGreaterThan(-1);
    const claims = await import("@/app/api/experiments/[id]/claims/route");
    const claim = (use: string) => claims.POST(new Request("http://t/c", { method: "POST", body: JSON.stringify({ index, use }) }), { params: Promise.resolve({ id }) });

    expect((await claim("pending")).status).toBe(200);
    const { data: confirmed } = await db.from("variant_revisions").select("*").eq("id", rev.id).single();
    expect(confirmed.variant_html).toContain("under 60 seconds");
    expect(confirmed.changes[index]).toMatchObject({ use_pending: true });
    expect(confirmed.content_hash).not.toBe(rev.content_hash);

    const decision = await import("@/app/api/experiments/[id]/decision/route");
    const approve = (content_hash: string) =>
      decision.POST(new Request("http://t/d", { method: "POST", body: JSON.stringify({ action: "approve", content_hash }) }), { params: Promise.resolve({ id }) });
    expect((await approve(rev.content_hash)).status).toBe(409);

    expect((await claim("safe")).status).toBe(200);
    const { data: removed } = await db.from("variant_revisions").select("*").eq("id", rev.id).single();
    expect(removed.variant_html).not.toContain("under 60 seconds");
    expect((await approve(removed.content_hash)).status).toBe(200);
    // Locked once approved.
    expect((await claim("pending")).status).toBe(409);
  }, 90_000);

  it("confirms or removes every pending claim at once, and one approval covers the whole page", async () => {
    const id = await newTwoVersionExperiment();
    const exp = await runUntilIdle(id);
    const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
    const pending = rev.changes.filter((c: { pending_after?: string }) => c.pending_after);
    expect(pending.length).toBeGreaterThan(1);
    const claims = await import("@/app/api/experiments/[id]/claims/route");
    const all = (use: string) => claims.POST(new Request("http://t/c", { method: "POST", body: JSON.stringify({ all: true, use }) }), { params: Promise.resolve({ id }) });

    expect((await all("pending")).status).toBe(200);
    const { data: on } = await db.from("variant_revisions").select("*").eq("id", rev.id).single();
    expect(on.changes.filter((c: { pending_after?: string; use_pending?: boolean }) => c.pending_after && c.use_pending)).toHaveLength(pending.length);
    expect(on.variant_html).toContain("under 60 seconds");

    expect((await all("safe")).status).toBe(200);
    const { data: off } = await db.from("variant_revisions").select("*").eq("id", rev.id).single();
    expect(off.changes.some((c: { use_pending?: boolean }) => c.use_pending)).toBe(false);
    expect(off.variant_html).not.toContain("under 60 seconds");

    // No claim decided one by one: a single approval still starts the test.
    const decision = await import("@/app/api/experiments/[id]/decision/route");
    const res = await decision.POST(new Request("http://t/d", { method: "POST", body: JSON.stringify({ action: "approve", content_hash: off.content_hash }) }), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    expect((await db.from("experiments").select("status").eq("id", id).single()).data.status).toBe("active");
  }, 90_000);

  it("counts either next step, and reports click type, sections reached and where clicks happened", async () => {
    const id = await newTwoVersionExperiment();
    const exp = await runUntilIdle(id);
    const { data: rev } = await db.from("variant_revisions").select("content_hash").eq("id", exp.current_revision_id).single();
    const decision = await import("@/app/api/experiments/[id]/decision/route");
    await decision.POST(new Request("http://t/d", { method: "POST", body: JSON.stringify({ action: "approve", content_hash: rev.content_hash }) }), { params: Promise.resolve({ id }) });

    // The tracker gets both destinations.
    const { renderArm } = await import("@/lib/workflow/sandbox");
    const page = renderArm({ html: "<html><head></head><body><h1>x</h1></body></html>", experimentId: id, primaryCtaId: "b1", arm: "B", track: true, nonce: "n", targets: exp.decision_rule.conversion_targets });
    expect(page).toContain('"platform":"https://example.com/build"');
    expect(page).toContain('"sales":"https://example.com/contact-us"');
    expect(page).toContain("IntersectionObserver");

    // Real visitors, recorded the way the beacons record them.
    const { recordEvent, recordEngagement, readBeacon } = await import("@/lib/workflow/sandbox");
    expect(await readBeacon(new Request("http://t", { method: "POST", body: JSON.stringify({ kind: "sales", section: 2, label: "Talk to us" }) }))).toEqual({ kind: "sales", section: 2, label: "Talk to us" });
    expect(await readBeacon(new Request("http://t", { method: "POST", body: "junk" }))).toEqual({ kind: "", section: -1, label: "" });
    for (let i = 0; i < 6; i++) {
      const arm = i % 2 ? "B" : "A";
      const v = { experiment_id: id, visitor_id: `v${i}`, arm, source: "real" } as const;
      await recordEvent(db, { ...v, type: "exposure" });
      await recordEngagement(db, { ...v, kind: "section", section: 0, label: "Hero" });
      if (i < 4) await recordEngagement(db, { ...v, kind: "section", section: 1, label: "From interest to action" });
    }
    await recordEvent(db, { experiment_id: id, visitor_id: "v1", arm: "B", type: "conversion", source: "real" });
    await recordEngagement(db, { experiment_id: id, visitor_id: "v1", arm: "B", source: "real", kind: "click", section: 0, label: "Hero", cta_kind: "sales" });
    await recordEngagement(db, { experiment_id: id, visitor_id: "v1", arm: "B", source: "real", kind: "click", section: 0, label: "Hero", cta_kind: "sales" }); // duplicate, ignored

    // The labelled demos carry synthetic engagement too.
    const sim = await import("@/app/api/experiments/[id]/simulate/route");
    expect((await sim.POST(new Request("http://t/s", { method: "POST", body: JSON.stringify({ scenario: "clear" }) }), { params: Promise.resolve({ id }) })).status).toBe(200);

    const { loadReport } = await import("@/lib/workflow/report");
    const report = await loadReport(db, id);
    const real = report.analyses.find((a) => a.source === "real")!;
    expect(real.analysis.B.conversions).toBe(1);
    expect(real.engagement!.clicks).toEqual({ A: { platform: 0, sales: 0 }, B: { platform: 0, sales: 1 } });
    expect(real.engagement!.sections.map((s) => [s.section, s.A, s.B])).toEqual([
      [0, 3, 3],
      [1, 2, 2],
    ]);
    expect(real.engagement!.click_sections).toEqual([{ section: 0, label: { A: "", B: "Hero" }, A: 0, B: 1 }]);
    const clear = report.analyses.find((a) => a.scenario === "clear")!;
    expect(clear.label).toMatch(/^SIMULATED: clear win/);
    expect(clear.analysis.verdict).toBe("ship_b");
    const c = clear.engagement!.clicks;
    expect(c.A.platform + c.A.sales).toBe(clear.analysis.A.conversions);
    expect(c.B.platform + c.B.sales).toBe(clear.analysis.B.conversions);
    expect(clear.engagement!.sections[0].A).toBe(clear.analysis.A.exposures); // everyone sees the first section

    // "Download report": the whole page in one file, simulated and real kept apart.
    const exportRoute = await import("@/app/api/experiments/[id]/export/route");
    const res = await exportRoute.GET(new Request("http://t/e"), { params: Promise.resolve({ id }) });
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="experiment-/);
    const md = await res.text();
    for (const h of ["## 3. Before and after", "### After v1 · for all industries", "## 4. Teardown of your page today", "## 5. Approval", "## 6. What we expect", "## 7. Simulated test"]) expect(md).toContain(h);
    expect(md).toContain("| SIMULATED · Example: a clear win |");
    expect(md).toMatch(/\| REAL visitors \| 0\.00% \(0\/3\) \| 33\.33% \(1\/3\)/);
  }, 90_000);

  it("when no safe wording comes back, a claim stays pending with today's text live, and B is never reverted wholesale", async () => {
    behaviour.repairFails = true;
    const id = await newTwoVersionExperiment();
    const exp = await runUntilIdle(id);
    behaviour.repairFails = false;
    expect(exp.status).toBe("awaiting_approval");
    const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
    expect(rev.rev_no).toBe(1); // no automatic rewrite
    const fixed = rev.changes.find((c: { pending_after?: string }) => c.pending_after === "Call every lead in their own language at 99.9% accuracy");
    expect(fixed.after).toBe(fixed.before);
    expect(rev.variant_html).not.toContain("99.9%");
    // The rest of the analysis's page is still there.
    expect(rev.variant_html).toContain("No more leads going cold");
  }, 90_000);
});

describe("the analysis's page plan decides which folds go", () => {
  it("cuts the folds the plan cuts, fills the rest in the analysis's order, and adds what's left after them", async () => {
    behaviour.withPlan = true;
    try {
      const id = await newTwoVersionExperiment();
      const exp = await runUntilIdle(id);
      expect(exp.status).toBe("awaiting_approval");
      expect(exp.assessment.rebuild.page_plan.map((p: { decision: string }) => p.decision)).toEqual(["rewrite", "rewrite", "cut"]);
      const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
      const html = rev.variant_html as string;
      // S3 "Talk to us" is cut; S2 takes the motivation; anxiety and the FAQ, with no fold left, come after it.
      expect(rev.changes.some((c: { op: string; before?: string }) => c.op === "remove_section" && c.before === "Talk to us")).toBe(true);
      expect(html).not.toContain(">Contact us<");
      expect(html).toContain("Removed in this version: “Talk to us”");
      expect(html.indexOf("No more leads going cold")).toBeLessThan(html.indexOf("Your brand stays safe"));
      expect(html.indexOf("Your brand stays safe")).toBeLessThan(html.indexOf("Questions buyers ask"));
      expect(rev.projection.coverage_gaps).toEqual([]);
      expect(rev.claim_check.rules.pass).toBe(true);
    } finally {
      behaviour.withPlan = false;
    }
  }, 90_000);

  it("a reviewer's note goes to the model writer, which acts on it", async () => {
    const id = await newTwoVersionExperiment();
    const exp = await runUntilIdle(id);
    const { data: rev } = await db.from("variant_revisions").select("content_hash").eq("id", exp.current_revision_id).single();
    calls.length = 0;
    const decision = await import("@/app/api/experiments/[id]/decision/route");
    const res = await decision.POST(
      new Request("http://t/d", { method: "POST", body: JSON.stringify({ action: "revise", content_hash: rev.content_hash, note: "Lead with the language point" }) }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    const after = await runUntilIdle(id);
    expect(after.status).toBe("awaiting_approval");
    const writer = calls.find((c) => c.user.startsWith("task: ab_variant\n"));
    expect(writer?.user).toContain("Lead with the language point");
  }, 90_000);
});

describe("After v2 is for an industry and buyer group from the built-in research", () => {
  it("the answers step takes an industry and buyer group, and After v2 is written for them", async () => {
    const { personaIcp, findPersona, INDUSTRIES } = await import("@/lib/workflow/personas");
    // Every industry has both groups, with titles, and maps to a row of the ICP table.
    for (const ind of INDUSTRIES) {
      expect(ind.titles.executive.length).toBeGreaterThan(0);
      expect(ind.titles.champion.length).toBeGreaterThan(0);
      const { data } = await db.from("icps").select("id").eq("id", ind.icp_id).maybeSingle();
      expect(data?.id).toBe(ind.icp_id);
    }
    expect(findPersona("real-estate:executive")?.industry.name).toBe("Real estate");
    expect(findPersona("real-estate:boss")).toBeNull();
    expect(personaIcp("real-estate:champion")!.description).toContain("Director AI & Technology");

    // A page waiting for answers, with a platform button and a sales button.
    const id = await newTwoVersionExperiment();
    await db.from("experiments").update({ status: "needs_input", pending_step: null, teardown_request: null }).eq("id", id);
    const snapRow = (await db.from("page_snapshots").select("blocks").eq("experiment_id", id).single()).data;
    const build = snapRow.blocks.find((b: { text: string }) => b.text === "Build an agent");
    const answers = await import("@/app/api/experiments/[id]/answers/route");
    const send = (body: unknown) => answers.POST(new Request("http://t/a", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    // The persona must match its industry's ICP row.
    expect((await send({ icp_id: "growth-lending", industry: "real-estate:executive", intended_action: 'Click "Build an agent"', primary_cta_id: build.id, voc: { choice: "none" } })).status).toBe(400);
    const ok = await send({
      icp_id: "growth-real-estate",
      industry: "real-estate:executive",
      intended_action: 'Click "Build an agent"',
      primary_cta_id: build.id,
      voc: { choice: "none" },
      teardown_request: { company_context: "Voice agents for Indian enterprises." },
    });
    expect(ok.status).toBe(200);
    calls.length = 0;
    const exp = await runUntilIdle(id);
    expect(exp.status).toBe("awaiting_approval");
    expect(exp.teardown_request.industry).toBe("real-estate:executive");
    // After v2's writer got the executive buyers in real estate, with their titles from the research.
    const c = calls.find((x) => x.user.startsWith("task: rebuild (C"))!;
    expect(c.user).toMatch(/^task: rebuild \(C, Executive buyers, real estate/);
    expect(c.user).toContain("Chief AI & Strategy Officer, CTO, CIO, CMO");
    expect(exp.assessment.rebuild_industry.industry).toEqual({ id: "real-estate:executive", name: "Executive buyers, real estate" });
  }, 90_000);
});

