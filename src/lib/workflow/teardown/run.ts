import "server-only";
import { jsonCall } from "@/lib/llm";
import type { Block } from "../blocks";
import { CHECKLIST, checklistForPrompt } from "./checklist";
import { requestForPrompt, type TeardownRequest } from "./request";
import { inspectPage, pageForPrompt, type InspectedPage } from "./pages";
import { mergeChecks, rollup } from "./rollup";
import { PassASchema, PassBSchema, PassCSchema, RebuildSchema, SynthesisSchema, type CheckResult, type PassC, type Rebuild, type RebuildOutput, type Teardown } from "./schemas";
import { checkClaimRules } from "../claim-rules";
import { destinationsForPrompt, type Destinations } from "../destinations";
import { pageSections, sectionsForPrompt, siteChrome } from "../sections";
import { icpForPrompt, type Icp } from "../assess";
import { cleanCopy } from "../copy-clean";

// Runs the teardown (phase 1) as separate calls (A, B, C in batches,
// synthesis), then the rebuild (phase 2). Every call gets the same system
// prompt (prompts/system/system-prompt.md, via buildSystemPrompt) and
// asks for ONE part as JSON; code merges the parts and computes all totals.

export type TeardownInput = {
  targetUrl: string | null;
  sourceNote: string;
  blocks: Block[];
  primaryCta: { id: string; text: string; href?: string } | null;
  audience: string; // chosen ICP, used when target_audience_override is empty
  goal: string; // intended action, used when primary_conversion_goal is empty
  request: TeardownRequest;
  /** Forms on the landing page itself (from its HTML), if any. */
  landingForms?: InspectedPage | null;
  /** The agent's system prompt for this run (buildSystemPrompt): identical for every call. */
  system: string;
  /** The page's two next steps (build an agent, talk to sales). */
  destinations?: Destinations;
  /** The industry for version C, if this experiment has one. */
  industry?: Icp | null;
};

const CAPTURE_LIMITS = [
  "The page was read from its server-rendered HTML (scripts removed); it was not rendered in a browser, so there is no screenshot and no separate mobile viewport. Visual-dominance judgements are based on element order, labels and repetition only.",
  "Audio samples, videos and interactive widgets that load with JavaScript could not be played or tested.",
];

function pageContext(input: TeardownInput, pages: InspectedPage[]): string {
  const sections = input.blocks.filter((b) => b.kind === "heading").map((b) => `${"  ".repeat(Math.max(0, (b.level ?? 2) - 1))}[${b.id}] ${b.text}`);
  const ctas = input.blocks.filter((b) => b.kind === "cta").map((b) => `[${b.id}] "${b.text}"${b.href ? ` -> ${b.href}` : ""}`);
  // The site's header (menu, announcement bar) is labelled so it is never read as this page's hero.
  const chrome = siteChrome(input.blocks);
  const all = input.blocks
    .slice(0, 220)
    .map((b) => `[${b.id}] ${chrome.has(b.id) ? "site header (not this page's copy) " : ""}${b.kind}${b.level ? ` h${b.level}` : ""}: ${b.text}`)
    .join("\n");
  return `PAGE (loaded for you; you cannot browse): ${input.targetUrl ?? "(no URL)"}
Source: ${input.sourceNote}
Limits of what was observed:
- ${CAPTURE_LIMITS.join("\n- ")}

SECTIONS IN ORDER (headings):
${sections.join("\n") || "(no headings found)"}

CTAs (label -> destination):
${ctas.join("\n") || "(none found)"}
Primary conversion CTA chosen by the user: ${input.primaryCta ? `[${input.primaryCta.id}] "${input.primaryCta.text}"` : "(none)"}

FULL PAGE CONTENT (block id, kind, text), top to bottom:
${all}

OTHER PAGES INSPECTED (not submitted):
${pages.length ? pages.map(pageForPrompt).join("\n\n") : "(none)"}`;
}

const JSON_ONLY =
  "For THIS call, ignore the full output format: return ONLY the JSON object described below, nothing else. Quote page copy exactly and briefly (under 15 words per quote). Keep each field to one or two short sentences.";

async function call<T>(schema: import("zod").ZodType<T>, user: string, models: string[], system: string, task = "teardown"): Promise<T> {
  const { data, usage } = await jsonCall({ schema, system, user: `task: ${task}\n\n${user}`, temperature: 0.1, maxTokens: 8000 });
  models.push(usage.model);
  return data as T;
}

export async function runTeardown(input: TeardownInput): Promise<Teardown> {
  const models: string[] = [];
  const request = requestForPrompt(input.targetUrl, input.request, input.audience, input.goal);

  // Research step 3 + 5: follow the primary CTA one step; read extra pages.
  const toInspect: Array<{ url: string; role: InspectedPage["role"] }> = [];
  const resolve = (href?: string) => {
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) return null;
    try {
      return new URL(href, input.targetUrl ?? undefined).toString();
    } catch {
      return null;
    }
  };
  const ctaUrl = resolve(input.primaryCta?.href);
  if (ctaUrl) toInspect.push({ url: ctaUrl, role: "post_cta" });
  for (const u of input.request.additional_pages_in_scope) toInspect.push({ url: u, role: "additional" });
  const pages = await Promise.all(toInspect.map((p) => inspectPage(p.url, p.role)));
  // Form Design is only sent to the model if a form was actually observed;
  // otherwise every row is N/A per the checklist.
  if (input.landingForms?.forms.some((f) => f.fields.length > 0)) pages.unshift(input.landingForms);
  const formSeen = pages.some((p) => p.ok && !p.behind_login && p.forms.some((f) => f.fields.length > 0));
  const forced: Record<string, string> = {};
  if (!formSeen) {
    const post = pages.find((p) => p.role === "post_cta");
    const loginUrl = post && /\/(login|signin|sign-in|auth)\b/i.test(post.url);
    const why = !ctaUrl
      ? "No form on the page, and the primary CTA has no destination to follow."
      : post?.behind_login || loginUrl
        ? `The primary CTA leads to a login page (${post?.url}${post && !post.ok ? `, ${post.status}` : ""}); the form behind it could not be reached.`
        : post && !post.ok
          ? `The post-CTA page (${post.url}) could not be loaded (${post.status}), so its form could not be inspected.`
          : `No form found on the page or on the post-CTA page (${ctaUrl}) in its server HTML.`;
    for (const c of CHECKLIST.filter((c) => c.requirement === 7)) forced[c.id] = why;
  }
  if (!input.request.traffic_source_and_ad_copy.trim()) forced["1.2"] = "No ad copy, keyword or traffic source was supplied.";

  const ctx = pageContext(input, pages);
  const head = `${request}\n\n${ctx}\n\n${JSON_ONLY}`;

  // Passes A, B and the checklist batches are independent: run them together.
  const passAP = call(
    PassASchema,
    `${head}

Do Pass A (messaging flow). First write the buyer messaging data: from <voice_of_customer> (system prompt) and/or <messaging_data> if supplied (source "messaging_data"; quote the customers' own words), otherwise a short hypothesis (source "hypothesis").
Then one row per: UVP; Motivation x (desired outcomes, pain points, purchase prompts); Value x (unique benefits & advantages, delightful features, dealbreaker needs); Anxiety x (uncertainties, objections, perceived risks); CTA. That is 11 rows.
JSON: {"buyer_hypothesis":{"source":"hypothesis","motivation":"...","value":"...","anxiety":"..."},"rows":[{"element":"Motivation","sub_type":"pain points","buyer_needs":"...","page_says":"\\"quote\\" or Not on page","gap":"..."}]}`,
    models,
    input.system,
    "teardown (Pass A)"
  );

  const passBP = call(
    PassBSchema,
    `${head}

Do Pass B (page architecture). Map the page's actual sections onto the 8 ideal slots: Navigation; Hero; Motivation-matching section; Value-demonstration section; Skepticism-addressing section; Climax section; Additional objections (FAQ); Final CTA repeated. One row per slot.
JSON: {"sections_in_order":["..."],"rows":[{"slot":"Hero","status":"present|partial|missing","section":"which page section fills it","proof":"proof in this section, or none","issue":"..."}],"ordering_note":"one or two lines on ordering problems, or empty"}`,
    models,
    input.system,
    "teardown (Pass B)"
  );

  const batches: string[][] = [
    CHECKLIST.filter((c) => c.requirement <= 4).map((c) => c.id),
    CHECKLIST.filter((c) => c.requirement === 5 || c.requirement === 6).map((c) => c.id),
  ];
  if (formSeen) batches.push(CHECKLIST.filter((c) => c.requirement === 7).map((c) => c.id));

  const batchPs = batches.map((batch, i) => {
    const ids = batch.filter((id) => !forced[id]);
    if (!ids.length) return Promise.resolve({ checks: [] } as PassC);
    const userAdded = i === batches.length - 1 && input.request.items_to_skip_or_add.trim()
      ? `\nAlso apply <items_to_skip_or_add>: mark skipped checks N/A "Excluded by user."; add any user-added checks as extra rows with ids "U1", "U2"... and include "item", "pillar" (Motivation|Value|Anxiety|CTA) and "requirement" (1-7, or 8 for a new user-added requirement).`
      : "";
    return call(
      PassCSchema,
      `${head}

Do Pass C (scored checklist) for ONLY these checks:
${checklistForPrompt(ids)}
${userAdded}
Score each 0, 1, 2 or "N/A" (with na_reason). details = the evidence, quoting short exact page copy or describing what you looked for and where. solution = a specific fix with ready-to-use replacement copy where the fix is copy, or "—" for a 2.
JSON: {"checks":[{"id":"${ids[0]}","score":1,"na_reason":"","details":"...","solution":"..."}]}`,
      models,
      input.system,
      "teardown (Pass C checklist batch)"
    );
  });
  const [passA, passB, ...batchResults] = await Promise.all([passAP, passBP, ...batchPs]);
  const results: PassC["checks"] = batchResults.flatMap((r) => r.checks);
  const checks: CheckResult[] = mergeChecks(results, forced, { allowUserAdded: !!input.request.items_to_skip_or_add.trim() });
  const totals = rollup(checks);

  // Synthesis: sections 1, 2, 7, 8, 9 of the output format.
  const weak = checks.filter((c) => c.score !== null && c.score < 2).map((c) => `${c.id} (${c.pillar}) score ${c.score}: ${c.details}`);
  const synthesis = await call(
    SynthesisSchema,
    `${head}

The passes are done. Computed totals (use these numbers exactly): overall ${totals.overall.earned}/${totals.overall.possible} (${totals.overall.pct}%); by pillar ${totals.by_pillar
      .map((p) => `${p.pillar} ${p.earned}/${p.possible}`)
      .join(", ")}; weakest pillar ${totals.weakest_pillar}.
Messaging gaps (Pass A): ${passA.rows.map((r) => `${r.element}/${r.sub_type}: ${r.gap}`).join(" | ")}
Architecture (Pass B): ${passB.rows.map((r) => `${r.slot}: ${r.status}${r.issue ? ` (${r.issue})` : ""}`).join(" | ")}
Checks below 2: ${weak.join(" | ")}

Now write: the Snapshot (3-5 sentences, include the overall score and weakest pillar); the Assumptions (pages reviewed, what could not be loaded or tested, whether buyer data came from the research or is a hypothesis, assumptions for empty request fields); the Top 5 priority fixes ranked by impact relative to effort (problem in one line, the fix, draft copy, checks and pillar resolved); and a falsifiable hypothesis for testing fix #1 as an A/B variant of THIS page's copy and order: "If we <change> for <buyer>, then <the primary conversion> will increase because <evidence>".
The rebuilt page is written in a separate rebuild call, so do not write a page outline here.
Draft copy must not invent product facts, numbers, customers or certifications that are not on the page; where a fix needs one, flag it as in <grounding>.
JSON: {"snapshot":"...","assumptions":["..."],"top_fixes":[{"rank":1,"problem":"...","fix":"...","draft_copy":"...","checks":["1.1"],"pillar":"Value"}],"hypothesis":"..."}`,
    models,
    input.system,
    "teardown (synthesis)"
  );
  synthesis.top_fixes.sort((a, b) => a.rank - b.rank);

  return {
    version: 1,
    target_url: input.targetUrl,
    request: input.request as unknown as Record<string, unknown>,
    pages_reviewed: [
      { url: input.targetUrl ?? "(uploaded/pasted)", role: "landing page", note: input.sourceNote },
      ...pages.map((p) => ({ url: p.url, role: p.role === "post_cta" ? "post-CTA page" : "additional page", note: p.ok ? `${p.status}${p.behind_login ? "; login wall" : ""}; ${p.forms.length} form(s)` : p.status })),
    ],
    capture_limits: CAPTURE_LIMITS,
    pass_a: passA,
    pass_b: passB,
    checks,
    rollup: totals,
    synthesis,
    hypothesis: synthesis.hypothesis,
    chosen_fix: synthesis.top_fixes[0],
    models: [...new Set(models)],
  };
}

/** Re-scores the copy-dependent checks (requirements 1-6) for a variant;
 *  Form Design rows are carried over (the variant doesn't change forms). */
export async function rescoreChecks(input: TeardownInput, baseline: CheckResult[]): Promise<CheckResult[]> {
  const models: string[] = [];
  const request = requestForPrompt(input.targetUrl, input.request, input.audience, input.goal);
  const head = `${request}\n\n${pageContext(input, [])}\n\n${JSON_ONLY}`;
  const forced: Record<string, string> = {};
  for (const c of baseline) if (c.score === null) forced[c.id] = c.na_reason;
  const groups = [
    CHECKLIST.filter((c) => c.requirement <= 4).map((c) => c.id),
    CHECKLIST.filter((c) => c.requirement === 5 || c.requirement === 6).map((c) => c.id),
  ];
  const rescored = await Promise.all(groups.map((ids) => {
    const todo = ids.filter((id) => !forced[id]);
    if (!todo.length) return Promise.resolve({ checks: [] } as PassC);
    return call(
      PassCSchema,
      `${head}\n\nScore ONLY these checks for this page (Pass C), same rules:\n${checklistForPrompt(todo)}\nJSON: {"checks":[{"id":"${todo[0]}","score":1,"na_reason":"","details":"...","solution":"—"}]}`,
      models,
      input.system,
      "teardown (re-score the A/B variant's checks)"
    );
  }));
  const results: PassC["checks"] = rescored.flatMap((r) => r.checks);
  // carry Form Design + user-added rows over unchanged
  for (const c of baseline) if ((c.requirement >= 7 || c.user_added) && c.score !== null) results.push({ id: c.id, score: c.score, na_reason: "", details: c.details, solution: c.solution });
  return mergeChecks(results, forced, { allowUserAdded: baseline.some((c) => c.user_added) });
}

// ---- Phase 2: rebuild the page's copy from the teardown ----

const REBUILD_TIMEOUT_MS = 240_000;
// Common words the superlative rule matches that are not claims in rebuilt copy.
const NOT_CLAIMS = new Set(["only", "first"]);

/**
 * Numbers, certifications and superlatives the rebuilt copy adds that are not
 * on the current page and that the model did not flag itself. Works sentence
 * by sentence: a sentence carrying a [NEEDS …] flag is already accounted for.
 */
export function autoFlags(baselineText: string, out: RebuildOutput): string[] {
  const pieces: Array<{ where: string; text: string }> = [
    { where: "Hero", text: `${out.hero.headline}\n${out.hero.subhead}` },
    ...out.hero_alternatives.map((h, i) => ({ where: `Hero alternative ${i + 1}`, text: `${h.headline}\n${h.subhead}` })),
    ...out.sections.map((s) => ({ where: s.name || "Section", text: s.copy })),
  ];
  const flags: string[] = [];
  const seen = new Set<string>();
  for (const p of pieces) {
    for (const raw of p.text.split(/\n+|(?<=[.!?])\s+/)) {
      const sentence = raw.replace(/^\s*(?:[-•*]\s*)?(?:[A-Za-z ]{2,20}:\s+)?/, "").trim();
      if (!sentence || /\[NEEDS (?:PROOF|PRODUCT CONFIRMATION)/i.test(sentence)) continue;
      const { hits } = checkClaimRules(baselineText, [{ block_id: p.where, before: "", after: sentence }]);
      const claims = hits.filter((h) => h.kind !== "name" && h.kind !== "hedge_removed" && !(h.kind === "superlative" && NOT_CLAIMS.has(h.token)));
      if (!claims.length) continue;
      const key = `${p.where}|${sentence}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const kinds = [...new Set(claims.map((h) => h.kind))].join(", ");
      const quote = sentence.length > 140 ? `${sentence.slice(0, 137)}…` : sentence;
      flags.push(`[CHECK: "${quote}" (${p.where}) has a ${kinds} that is not on the current page: confirm it or remove it]`);
    }
  }
  return flags;
}

/** Phase 2: a rebuilt page (version B for all industries, or C for one), solving the teardown's findings. Throws on failure. */
export async function runRebuild(input: TeardownInput, t: Teardown, version: "B" | "C" = "B"): Promise<Extract<Rebuild, { status: "ok" }>> {
  if (version === "C" && !input.industry) throw new Error("No industry chosen for version C");
  const models: string[] = [];
  const request = requestForPrompt(input.targetUrl, input.request, input.audience, input.goal);
  const weak = t.checks.filter((c) => c.score !== null && c.score < 2).map((c) => `${c.id} (${c.pillar}) score ${c.score}: ${c.details} → ${c.solution}`);
  const findings = `TEARDOWN FINDINGS (phase 1, done): the problems the rebuild must solve.
Snapshot: ${t.synthesis.snapshot}
Totals: overall ${t.rollup.overall.earned}/${t.rollup.overall.possible} (${t.rollup.overall.pct}%); by pillar ${t.rollup.by_pillar.map((p) => `${p.pillar} ${p.earned}/${p.possible}`).join(", ")}; weakest pillar ${t.rollup.weakest_pillar}.
Messaging gaps (Pass A): ${t.pass_a.rows.map((r) => `${r.element}/${r.sub_type}: ${r.gap}`).join(" | ")}
Architecture (Pass B): ${t.pass_b.rows.map((r) => `${r.slot}: ${r.status}${r.issue ? ` (${r.issue})` : ""}`).join(" | ")}${t.pass_b.ordering_note ? `\nOrdering: ${t.pass_b.ordering_note}` : ""}
Checks below 2: ${weak.join(" | ")}
Top fixes: ${t.synthesis.top_fixes.map((f) => `${f.rank}. ${f.problem} → ${f.fix}`).join(" | ")}
Pages reviewed: ${t.pages_reviewed.map((p) => `${p.role}: ${p.url} (${p.note})`).join("; ")}`;

  const task = version === "B" ? "rebuild (B, all industries)" : `rebuild (C, ${input.industry!.name})`;
  const who =
    version === "B"
      ? `VERSION B, ALL INDUSTRIES. Audience:\n${input.audience}`
      : `VERSION C, ONE INDUSTRY: ${input.industry!.name}. Audience:\n${icpForPrompt(input.industry!)}\nThis version is a proposal, previewed but not tested.`;
  const user = `${request}

${pageContext(input, [])}

${destinationsForPrompt(input.destinations ?? {})}

CURRENT PAGE SECTIONS (main sections in order; plan every one in "page_plan", by its S-number):
${sectionsForPrompt(pageSections(input.blocks), input.blocks)}

${findings}

${who}

Now do phase 2 for this version: rebuild this page's copy, following <phase_2_rebuild> (with <uvp_method>, <editing_method> and <feature_sections>), <calls_to_action>, <assignment_rules> and <grounding>. Return ONLY the rebuild JSON below, nothing else. Put each section's copy in "copy" as one string, with labelled lines (Headline:, Subhead:, Body:, Bullets:, CTA:, Proof:). Every CTA leads to "platform" or "sales". Scores are out of 50.
JSON: {"summary":"...","audience":"...","hypothesis":"If we ... for ..., then ... will increase because ...","cta_plan":{"lead":"platform|sales","platform_label":"...","sales_label":"...","placement":"..."},"page_plan":[{"section":"S1","job_today":"hero","decision":"rewrite","new_job":"hero","position":1,"note":"..."},{"section":"S4","job_today":"value","decision":"repurpose","new_job":"motivation","position":2,"note":"..."},{"section":"S8","job_today":"none","decision":"cut","new_job":"","position":"","note":"..."}],"additions":[{"slot":"FAQ","layout_from":"S7","after":"S9"}],"sections":[{"name":"Hero","copy":"Headline: ...\\nSubhead: ...\\nCTA: ...\\nProof: ...","notes":"..."}],"hero":{"headline":"...","subhead":"...","score":42},"hero_alternatives":[{"headline":"...","subhead":"...","score":40,"hypothesis":"..."}],"after_click":"...","open_flags":["[NEEDS PROOF: ...]"]}`;

  const { data: raw, usage } = await jsonCall({
    schema: RebuildSchema,
    system: input.system,
    user: `task: ${task}\n\n${user}`,
    temperature: 0.3,
    maxTokens: 16_000,
    reasoningEffort: "medium",
  });
  models.push(usage.model);
  const baselineText = input.blocks.map((b) => b.text).join("\n");
  // Research codes and block ids stay in notes; the copy keeps only its [NEEDS PROOF] markers.
  const keep = { keepFlags: true };
  const data: RebuildOutput = {
    ...raw,
    sections: raw.sections.map((x) => ({ ...x, copy: cleanCopy(x.copy, keep) })),
    hero: { ...raw.hero, headline: cleanCopy(raw.hero.headline, keep), subhead: cleanCopy(raw.hero.subhead, keep) },
    hero_alternatives: raw.hero_alternatives.map((h) => ({ ...h, headline: cleanCopy(h.headline, keep), subhead: cleanCopy(h.subhead, keep) })),
    cta_plan: raw.cta_plan && { ...raw.cta_plan, platform_label: cleanCopy(raw.cta_plan.platform_label), sales_label: cleanCopy(raw.cta_plan.sales_label) },
  };
  return {
    status: "ok",
    ...data,
    version,
    ...(version === "C" ? { industry: { id: input.industry!.id, name: input.industry!.name } } : {}),
    auto_flags: autoFlags(baselineText, data),
    models,
    created_at: new Date().toISOString(),
  };
}

/** The rebuild for the workflow: never throws, and gives up after a few minutes, so it can't stop the teardown or the A/B test. */
export async function rebuildSafely(input: TeardownInput, t: Teardown, version: "B" | "C" = "B"): Promise<Rebuild> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runRebuild(input, t, version),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${REBUILD_TIMEOUT_MS / 60_000} minutes`)), REBUILD_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    return {
      status: "failed",
      error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
      created_at: new Date().toISOString(),
      version,
      ...(version === "C" && input.industry ? { industry: { id: input.industry.id, name: input.industry.name } } : {}),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
