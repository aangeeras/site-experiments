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
const behaviour = { rebuildFails: false };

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
    } else if (u.startsWith("task: rebuild")) {
      if (behaviour.rebuildFails) throw new Error("provider overloaded");
      data = {
        summary: "Speaks to the growth lead; leads with every lead called in their language.",
        sections: [
          { name: "Hero", copy: { headline: "Call every lead in their own language", subhead: "AI agents for Indian lending teams", cta: "See which leads are ready" }, notes: "N01, N05" },
          { name: "Motivation", copy: "Headline: No more leads going cold\nBody: Price starts at ₹3/min.", notes: "IN-LEN-15" },
          { name: "Anxiety", copy: "Body: Replies in under 500ms [NEEDS PROOF: latency figure]", notes: "N07" },
        ],
        hero: { headline: "Call every lead in their own language", subhead: "AI agents for Indian lending teams", score: 42 },
        hero_alternatives: [{ headline: "Stop losing leads after 7pm", subhead: "", score: 38, hypothesis: "Pain beats desire for this buyer" }],
        after_click: "The demo form should promise a call in the buyer's language.",
        open_flags: ["[NEEDS PROOF: latency figure]"],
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
    expect(t.rebuild.auto_flags).toEqual([
      '[CHECK: "Stop losing leads after 7pm" (Hero alternative 1) has a number that is not on the current page: confirm it or remove it]',
      '[CHECK: "Price starts at ₹3/min." (Motivation) has a number that is not on the current page: confirm it or remove it]',
    ]);

    // The A/B variant was written, checked and saved as before.
    const { data: rev } = await db.from("variant_revisions").select("*").eq("id", exp.current_revision_id).single();
    expect(rev.changes[0].after).toBe("Qualify every lead in their own language");
    expect(rev.claim_check.final).toBe("needs_human"); // Jev mock = uncertain, as before
    expect(rev.functional_check.passed).toBe(true);

    // One system prompt for every agent call, identical and cacheable; the task is in the user message.
    const { buildSystemPrompt } = await import("@/lib/workflow/prompt");
    const agent = calls.filter((c) => c.user.startsWith("task: "));
    expect(agent.map((c) => c.user.split("\n")[0])).toEqual(
      expect.arrayContaining(["task: teardown (Pass A)", "task: teardown (Pass B)", "task: teardown (synthesis)", "task: rebuild", "task: ab_variant"])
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
