import "server-only";
import { jsonCall, type LlmUsage } from "@/lib/llm";
import { blocksForPrompt, type Block } from "./blocks";
import { icpForPrompt, type Icp } from "./assess";
import { VariantSchema } from "./schemas";
import { z } from "zod";
import { checkClaimRules } from "./claim-rules";
import { validateChanges, type AppliedChange } from "./variant";
import { destinationsForPrompt, type Destinations } from "./destinations";
import { pageSections, sectionOfBlock, sectionsForPrompt, type PageSection } from "./sections";
import { composeFromRebuild } from "./compose";
import type { Rebuild } from "./teardown/schemas";

type RebuildOk = Extract<Rebuild, { status: "ok" }>;

/** A rebuilt version, as the writer needs it: hypothesis, CTA plan, section copy and the claims still to confirm. */
function versionForPrompt(b: RebuildOk, label: "B" | "C"): string {
  const cta = b.cta_plan;
  return `VERSION ${label} (${label === "B" ? "all industries" : `one industry: ${b.industry?.name ?? ""}`}), the rebuilt page to carry into the live page:
Audience: ${b.audience || "business buyers in any industry"}
Hypothesis (the one this test tests): ${b.hypothesis}
Calls to action: ${cta ? `lead with ${cta.lead}; platform button "${cta.platform_label}"; sales button "${cta.sales_label}"; placement: ${cta.placement}` : "(no plan given: keep the page's main button, add a sales button where it serves the hypothesis)"}
Hero: ${b.hero.headline}${b.hero.subhead ? ` / ${b.hero.subhead}` : ""}
Sections, in order:
${b.sections.map((s, i) => `${i + 1}. ${s.name}\n${s.copy}`).join("\n\n")}
Claims in version B that are not yet confirmed (pending: give a safe "after" and the claim in "pending_after"):
${[...b.open_flags, ...b.auto_flags].map((f) => `- ${f}`).join("\n") || "- none"}`;
}

/** Edits that put the rebuild's headline and subhead into the hero, for whichever of the two no edit already changed. */
export function heroEdits(
  ok: Array<Pick<AppliedChange, "block_id" | "op">>,
  blocks: Block[],
  sections: PageSection[],
  versionB: Pick<RebuildOk, "hero"> | null | undefined
): Array<{ block_id: string; op: "rewrite"; after: string; rationale: string }> {
  const h = versionB?.hero;
  const top = sections[0];
  if (!h?.headline || !top?.heading_id) return [];
  const edited = (id: string) => ok.some((c) => c.block_id === id && (c.op === "rewrite" || c.op === "remove_section"));
  if (ok.some((c) => c.block_id === top.heading_id && c.op === "remove_section")) return [];
  const out: Array<{ block_id: string; op: "rewrite"; after: string; rationale: string }> = [];
  if (!edited(top.heading_id)) out.push({ block_id: top.heading_id, op: "rewrite", after: h.headline, rationale: "The new promise (UVP) from the rebuilt page" });
  const sub = blocks.find((b) => top.block_ids.includes(b.id) && b.kind === "paragraph");
  if (h.subhead && sub && !edited(sub.id)) out.push({ block_id: sub.id, op: "rewrite", after: h.subhead, rationale: "The new promise's subhead from the rebuilt page" });
  return out;
}

function guardOf(opts: { baselineHtml?: string; primaryCtaId: string | null }) {
  return opts.baselineHtml ? { html: opts.baselineHtml, primaryCtaId: opts.primaryCtaId } : undefined;
}

export async function generateVariant(opts: {
  blocks: Block[];
  icp: Icp;
  intendedAction: string;
  primaryCtaId: string | null;
  hypothesis: string;
  fix: { problem: string; fix: string; draft_copy?: string };
  feedback?: string | null;
  previous?: AppliedChange[] | null;
  /** The agent's system prompt for this run (buildSystemPrompt). */
  system: string;
  /** The page's two next steps; added buttons may only lead here. */
  destinations?: Destinations;
  /** The page today: edits that would remove the main button's section are refused. */
  baselineHtml?: string;
  /** Version B's rebuild: when given, the variant carries it into every section (the full rework). */
  versionB?: RebuildOk | null;
  /** Which version is carried: B (the tested variant) or C (a page previewed only). Default B. */
  label?: "B" | "C";
}): Promise<{ changes: AppliedChange[]; summary: string; rejected: unknown[]; usage: LlmUsage; coverage_gaps?: string[] }> {
  if (opts.versionB) return reworkVariant({ ...opts, versionB: opts.versionB });

  const { data, usage } = await jsonCall({
    schema: VariantSchema,
    // The variant writer's rules live in <ab_variant_mode> of the agent's system prompt.
    system: opts.system,
    user: `task: ab_variant
Follow <ab_variant_mode> exactly.

${icpForPrompt(opts.icp)}
Intended action: ${opts.intendedAction}${opts.primaryCtaId ? ` (primary CTA block [${opts.primaryCtaId}])` : ""}

Hypothesis to test: ${opts.hypothesis}
Priority fix #1 from the teardown: ${opts.fix.problem} → ${opts.fix.fix}${opts.fix.draft_copy ? `\nDraft copy suggested by the teardown (adapt it to existing blocks; drop any [placeholder] you cannot fill from the page): ${opts.fix.draft_copy}` : ""}
This variant must be expressible as edits to the existing blocks below. If the fix needs new sections or new facts, implement the closest copy/order change that tests the same hypothesis.
${opts.feedback ? `\nFEEDBACK ON THE PREVIOUS VARIANT (must be addressed):\n${opts.feedback}\nPrevious edits: ${JSON.stringify((opts.previous ?? []).map((c) => ({ block_id: c.block_id, op: c.op, after: c.after })))}\n` : ""}
PAGE BLOCKS:
${blocksForPrompt(opts.blocks)}

Return JSON with 1-8 edits. Every "rewrite" and "cta" edit MUST include the full new text in "after". Example:
{"changes":[{"block_id":"b12","op":"rewrite","after":"The full replacement sentence goes here.","rationale":"why"},{"block_id":"b7","op":"cta","after":"New button label","rationale":"why"},{"block_id":"b40","op":"move_before","target_block_id":"b15","rationale":"why"}],"summary":"one sentence"}`,
    temperature: 0.4,
  });

  const { ok, rejected } = validateChanges(data.changes, opts.blocks, opts.destinations, guardOf(opts));
  if (ok.length === 0) {
    throw new Error(`The model proposed no applicable edits (${rejected.map((r) => r.reason).join("; ")})`);
  }
  return { changes: ok, summary: data.summary, rejected, usage };
}

const FinishSchema = z.object({
  sections: z
    .array(
      z.object({
        id: z.coerce.number(),
        headline: z.string().default(""),
        body: z.string().default(""),
        cards: z.array(z.object({ title: z.string(), description: z.string().default("") })).default([]),
      })
    )
    .default([]),
});

const isBareQuote = (b: string) => /^\s*[“"]/.test(b) && !/[”"]\s*[–—-]\s*\S/.test(b);

/**
 * The finishing pass, by the rebuild method in the system prompt: before the
 * analysis's sections go on the page, each one's headline, body and cards are
 * written the way <rebuild_steps> and <feature_sections> say. Buyers' words
 * become a "you"-focused narrative (never a raw quote unless it is an
 * attributed customer of this product); value cards are feature blocks
 * (capability title, then the problem in reverse with its context and the
 * benefit with the feature); anxiety cards are reassurances. Nothing new is
 * added: the analysis decided what each section says, and the claims check
 * runs on the result. If the pass fails, the analysis's own copy goes on,
 * without bare quotes.
 */
export async function finishSections<T extends { op: string; after?: string; body?: string; bullets?: string[]; rationale: string }>(
  changes: T[],
  system: string,
  audience: string
): Promise<T[]> {
  const targets = changes.map((c, i) => ({ c, i })).filter(({ c }) => c.op === "add_section");
  if (!targets.length) return changes;
  const withoutQuotes = (c: T): T => ({ ...c, bullets: c.bullets?.filter((b) => !isBareQuote(b)) });
  try {
    const { data } = await jsonCall({
      schema: FinishSchema,
      system,
      user: `task: finish copy
These are the rebuilt page's sections, in order, as the analysis wrote them, for: ${audience || "the buyer in the research"}. Before they go on the page, finish each one's words by <rebuild_steps> and <feature_sections>:
- Keep what each section says: its message, its order and its facts. Add no fact, number, customer name or claim that the section doesn't already have.
- Write to the reader in the second person ("you"), about their situation (Step 3). Use the buyers' own words from the research as raw material, but never paste a buyer's quote as copy. A quote stays a quote only when the section attributes it to a named customer of this product; then keep it once, short, with the name, at the end of the body.
- headline: the section's promise in the reader's terms, at most 12 words.
- body: one or two plain sentences that set up the cards.
- cards, one per bullet, same order and same count:
  - Motivation sections: the reader's pain or desired outcome, in their words. title (2 to 6 words), description (one sentence).
  - Value sections: a feature block. title = the capability (what the reader can now do); description = the problem in reverse with its context, then the benefit with the feature named.
  - Anxiety sections: a reassurance. title = the worry answered; description = how, with the proof the section has.
  - FAQ: title = the question, description = the answer.
- No research codes, no [NEEDS …] tags, no markdown, no quotation marks around titles.

${targets.map(({ c }, k) => `SECTION ${k} (${c.rationale.replace(/, from the analysis$/, "")})\nheadline: ${c.after ?? ""}\nbody: ${c.body ?? ""}\nbullets:\n${(c.bullets ?? []).map((b) => `- ${b}`).join("\n") || "- (none)"}`).join("\n\n")}

JSON: {"sections":[{"id":0,"headline":"…","body":"…","cards":[{"title":"…","description":"…"}]}]}`,
      temperature: 0.3,
      maxTokens: 6000,
      reasoningEffort: "medium",
    });
    const out = [...changes];
    targets.forEach(({ c, i }, k) => {
      const f = data.sections.find((x) => x.id === k);
      const n = c.bullets?.length ?? 0;
      if (!f || f.cards.length !== n) {
        out[i] = withoutQuotes(c);
        return;
      }
      out[i] = {
        ...c,
        after: f.headline.trim() || c.after,
        body: f.body.trim() || c.body,
        bullets: f.cards.map((x) => (x.description.trim() ? `${x.title.trim()} – ${x.description.trim()}` : x.title.trim())),
      };
    });
    return out;
  } catch {
    return changes.map((c) => (c.op === "add_section" ? withoutQuotes(c) : c));
  }
}

const RepairSchema = z.object({
  repairs: z.array(z.object({ block_id: z.string(), op: z.string().optional(), after: z.string() })).default([]),
});

/** Claims in an edit's live text that the current page doesn't have (numbers, certifications, superlatives). */
function unsupported(baselineText: string, c: AppliedChange): string[] {
  if (!(c.op === "rewrite" || c.op === "cta" || c.op === "add_cta")) return [];
  const { hits } = checkClaimRules(baselineText, [{ block_id: c.block_id, before: c.before, after: c.after ?? "" }]);
  return [...new Set(hits.filter((h) => h.kind !== "name").map((h) => h.token))];
}

/** Whether a piece of new copy holds a claim the current page doesn't support. */
function claimIn(baselineText: string, text: string): boolean {
  return checkClaimRules(baselineText, [{ block_id: "new", before: "", after: text }]).hits.some((h) => h.kind !== "name");
}

/**
 * A new section keeps only supported claims, without asking the model again:
 * unsupported bullets and body sentences are dropped, and a section whose
 * headline itself makes an unsupported claim is not added at all.
 */
function safeSection(baselineText: string, c: AppliedChange): AppliedChange | null {
  if (!c.after || claimIn(baselineText, c.after)) return null;
  const sentences = (c.body ?? "").match(/[^.!?]+[.!?]*\s*/g) ?? [];
  const body = sentences.filter((x) => !claimIn(baselineText, x)).join("").trim();
  const bullets = (c.bullets ?? []).filter((x) => !claimIn(baselineText, x));
  return { ...c, body: body || undefined, bullets };
}

/**
 * The writer sometimes puts a claim straight into the live text instead of
 * "pending_after". Rather than letting the claims check reject the edit (and
 * the whole version fall back to the current page), ask once for a safe
 * version of just those blocks: the safe text goes live, the original becomes
 * "Subject to approval". If no safe version comes back, the block keeps its
 * current text live and the claim stays pending; an added button is dropped.
 */
export async function repairClaims(changes: AppliedChange[], blocks: Block[], system: string): Promise<AppliedChange[]> {
  const baselineText = blocks.map((b) => b.text).join("\n");
  // A section replacing a fold keeps that fold's heading when its new headline makes an unsupported claim.
  const replaced = new Set(changes.filter((c) => c.op === "remove_section").map((c) => c.block_id));
  const heading = (id?: string) => blocks.find((b) => b.id === id)?.text;
  changes = changes
    .map((c) => {
      if (c.op !== "add_section") return c;
      const safe = safeSection(baselineText, c);
      if (safe || !c.target_block_id || !replaced.has(c.target_block_id)) return safe;
      return safeSection(baselineText, { ...c, after: heading(c.target_block_id) ?? c.after });
    })
    .filter((c): c is AppliedChange => c !== null);
  const flagged = changes.map((c, i) => ({ c, i, claims: unsupported(baselineText, c) })).filter((x) => x.claims.length);
  if (!flagged.length) return changes;
  let repairs: z.infer<typeof RepairSchema>["repairs"] = [];
  try {
    const { data } = await jsonCall({
      schema: RepairSchema,
      system,
      user: `task: ab_variant (repair)
These edits put claims into the live text that the current page doesn't support. For each one, write a safe version: keep the new message, tone and length, but without the flagged claims and without any other number, certification, superlative or customer name the current page doesn't have. Do not go back to the page's original text unless nothing else is honest.

${flagged.map(({ c, claims }) => `[${c.block_id}] ${c.op}: "${c.after}"\n  flagged: ${claims.join(", ")}`).join("\n")}

JSON: {"repairs":[{"block_id":"b5","op":"rewrite","after":"safe text"}]}`,
      temperature: 0.2,
      maxTokens: 4000,
    });
    repairs = data.repairs;
  } catch {
    repairs = [];
  }
  const out: Array<AppliedChange | null> = [...changes];
  for (const { c, i, claims } of flagged) {
    const r = repairs.find((x) => x.block_id === c.block_id && (!x.op || x.op === c.op))?.after?.replace(/\s*\[NEEDS [^\]]*\]/gi, "").trim();
    const pending = { pending_after: c.pending_after ?? c.after, pending_claim: c.pending_claim ?? claims.join(", ") };
    const safe = r && !unsupported(baselineText, { ...c, after: r }).length && r.toLowerCase() !== c.before.trim().toLowerCase() ? r : null;
    if (safe) out[i] = { ...c, ...pending, after: safe };
    else if (c.op === "add_cta") out[i] = null;
    else out[i] = { ...c, ...pending, after: c.before };
  }
  return out.filter((c): c is AppliedChange => c !== null);
}

type ReworkOpts = Parameters<typeof generateVariant>[0] & { versionB: RebuildOk };
type PlanEntry = RebuildOk["page_plan"][number];
type Addition = RebuildOk["additions"][number];

const EDIT_FORMAT = `Return JSON. Every "rewrite", "cta" and "add_cta" edit MUST include the full new text in "after" (supported claims only), as plain text with no markdown. For a pending claim, also give "pending_after" and "pending_claim". A "visual_note" gives, in "after", a one-line description of the sample image, placed after the block it belongs to. "remove_section" names the section's heading block. "add_section" names, in "block_id", the heading of the section it goes after and, in "target_block_id", the heading of the section whose layout it uses; "after" is its headline, "body" a short paragraph and "bullets" up to six short items. Example:
{"changes":[{"block_id":"b5","op":"rewrite","after":"Call every lead while they still care, in their own language","rationale":"Hero: N01, N05"},{"block_id":"b7","op":"cta","after":"Build your lead-qualification agent","rationale":"platform CTA"},{"block_id":"b7","op":"add_cta","destination":"sales","after":"Talk to sales","rationale":"decision-makers want a conversation first"},{"block_id":"b14","op":"rewrite","after":"Your agent calls every new enquiry within minutes.","pending_after":"Your agent calls every new enquiry in under 60 seconds.","pending_claim":"calls within 60 seconds","rationale":"N01"},{"block_id":"b40","op":"move_before","target_block_id":"b15","rationale":"proof before features"},{"block_id":"b22","op":"visual_note","after":"Call transcript in Hinglish, with the qualified fields highlighted","rationale":"show the language claim"},{"block_id":"b99","op":"remove_section","rationale":"plan: cut S8"},{"block_id":"b109","op":"add_section","target_block_id":"b12","after":"Questions buyers ask before going live","body":"Straight answers on languages, your CRM and consent.","bullets":["Which languages does it speak?","Does it work with our CRM?"],"rationale":"plan: add FAQ after S9"}],"summary":"one sentence"}`;

/** Splits the page's sections into up to three runs of similar size, in page order. */
export function sectionGroups(sections: PageSection[]): PageSection[][] {
  const total = sections.reduce((n, s) => n + s.block_ids.length, 0);
  const parts = total <= 120 || sections.length < 4 ? 1 : total <= 240 ? 2 : 3;
  const groups: PageSection[][] = [];
  let cur: PageSection[] = [];
  let size = 0;
  for (const s of sections) {
    cur.push(s);
    size += s.block_ids.length;
    if (groups.length < parts - 1 && size >= (total / parts) * (groups.length + 1)) {
      groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);
  return groups;
}

function planLine(p: PlanEntry, s: PageSection | undefined): string {
  return `${p.section}${s?.heading_id ? ` [${s.heading_id}]` : ""} "${(s?.heading ?? "").slice(0, 80)}": ${p.decision.toUpperCase()}${p.new_job ? `; new job: ${p.new_job}` : ""}${p.position ? `; position: ${p.position}` : ""}${p.note ? `; ${p.note}` : ""}`;
}

function additionLine(a: Addition, byKey: Map<string, PageSection>): string {
  const after = a.after ? byKey.get(a.after) : undefined;
  const layout = a.layout_from ? byKey.get(a.layout_from) : undefined;
  return `ADD "${a.slot}" after ${a.after ?? "?"}${after?.heading_id ? ` [${after.heading_id}]` : ""}, layout from ${a.layout_from ?? "?"}${layout?.heading_id ? ` [${layout.heading_id}]` : ""}`;
}

/** One call of the writer, for one part of the page. */
async function writePart(opts: ReworkOpts, part: { sections: PageSection[]; plan: PlanEntry[]; additions: Addition[]; outline: string; byKey: Map<string, PageSection>; note: string; whole: boolean }) {
  const label = opts.label ?? "B";
  const ids = new Set(part.sections.flatMap((s) => s.block_ids));
  const blocks = opts.blocks.filter((b) => ids.has(b.id));
  const where = part.whole ? "this page" : `this part of the page (${part.sections[0].key} to ${part.sections[part.sections.length - 1].key}; other parts are written separately, so edit only the blocks below)`;
  return jsonCall({
    schema: VariantSchema,
    system: opts.system,
    user: `task: ab_variant${opts.label === "C" ? " (C preview)" : ""}
Follow <ab_variant_mode> exactly: carry version ${label} into ${where}, section by section, following the page plan below. ${part.note} Keep the page's images; where a section needs a different image, add a "visual_note" describing the sample image.

${icpForPrompt(opts.icp)}
Main button today: ${opts.intendedAction}${opts.primaryCtaId ? ` (block [${opts.primaryCtaId}]). Never remove the section that holds it: rewrite that section instead, even where the plan says to cut it.` : ""}
Each block keeps its job: a button stays a short button label (a "cta" edit, at most 6 words); a card title or list item stays short; a heading over customer logos stays about customers; lines inside an illustration (a sample chat, a mock form) stay as they are. Never edit the site's header, menu or announcement bar. Write a section's longer copy into that section's paragraphs, not into short slots. Text under a tab, card or label stays about that tab, card or label (under "Real estate", it is about real estate). Never use the same line twice on the page, and never reuse a button label as a heading or list item. Change only what you mean to change: a line that only gains punctuation is not an edit.

${destinationsForPrompt(opts.destinations ?? {})}

${versionForPrompt(opts.versionB, label)}

THE WHOLE PAGE TODAY (main sections in order; "move_before" may target any of these headings):
${part.outline}

PAGE PLAN FOR ${part.whole ? "THE PAGE" : "THIS PART"} (do every item):
${part.plan.map((p) => planLine(p, part.byKey.get(p.section))).join("\n") || "- (no plan entries)"}
${part.additions.map((a) => additionLine(a, part.byKey)).join("\n")}
${opts.feedback ? `\nFEEDBACK ON THE PREVIOUS VARIANT (must be addressed):\n${opts.feedback}\nPrevious edits: ${JSON.stringify((opts.previous ?? []).filter((c) => ids.has(c.block_id)).map((c) => ({ block_id: c.block_id, op: c.op, after: c.after })))}\n` : ""}
PAGE BLOCKS (the live page; edit these, in their places):
${blocksForPrompt(blocks, 400)}

${EDIT_FORMAT}`,
    temperature: 0.3,
    maxTokens: part.whole ? 14_000 : 9_000,
  });
}

/**
 * Plan items the edits don't carry out: a section to rewrite or repurpose with
 * no rewrite in it, a section to cut that isn't removed, an addition not added.
 */
export function coverageGaps(changes: Array<Pick<AppliedChange, "block_id" | "op">>, plan: PlanEntry[], additions: Addition[], sections: PageSection[]) {
  const byKey = new Map(sections.map((s) => [s.key, s]));
  const plans: PlanEntry[] = [];
  const adds: Addition[] = [];
  for (const p of plan) {
    const s = byKey.get(p.section);
    if (!s || p.decision === "keep") continue;
    if (p.decision === "cut") {
      if (s.heading_id && !changes.some((c) => c.op === "remove_section" && c.block_id === s.heading_id)) plans.push(p);
    } else if (!changes.some((c) => (c.op === "rewrite" || c.op === "cta") && s.block_ids.includes(c.block_id))) {
      plans.push(p);
    }
  }
  const added = changes.filter((c) => c.op === "add_section").map((c) => sectionOfBlock(sections, c.block_id)?.key ?? "");
  for (const a of additions) {
    const i = added.indexOf(a.after ?? "") >= 0 ? added.indexOf(a.after ?? "") : added.length ? 0 : -1;
    if (i >= 0) added.splice(i, 1);
    else adds.push(a);
  }
  return { plan: plans, additions: adds };
}

function gapText(g: ReturnType<typeof coverageGaps>, byKey: Map<string, PageSection>): string[] {
  return [
    ...g.plan.map((p) => `${p.section} "${(byKey.get(p.section)?.heading ?? "").slice(0, 60)}": planned to ${p.decision}, but no edit does it`),
    ...g.additions.map((a) => `New section "${a.slot}" was planned but not added`),
  ];
}

/**
 * The full rework: version B carried into the live page, following the
 * rebuild's page plan (see <page_plan> and <ab_variant_mode>). A long page is
 * written in up to three parts at once, each seeing only its own sections; then
 * the edits are checked against the plan, and one more call fills what was
 * skipped. Anything still missing is reported as a coverage gap.
 */
/**
 * The full rework: the analysis's rebuilt page carried onto the live page by
 * code (composeFromRebuild), section by section, in the analysis's order. A
 * reviewer's "Request changes" note goes to the model writer instead, since it
 * has to act on the note.
 */
async function reworkVariant(opts: ReworkOpts): Promise<{ changes: AppliedChange[]; summary: string; rejected: unknown[]; usage: LlmUsage; coverage_gaps: string[] }> {
  if (!opts.feedback) {
    const composed = await finishSections(
      composeFromRebuild({ blocks: opts.blocks, rebuild: opts.versionB, destinations: opts.destinations ?? {}, primaryCtaId: opts.primaryCtaId }),
      opts.system,
      opts.versionB.audience
    );
    if (composed.length) {
      const { ok, rejected } = validateChanges(composed, opts.blocks, opts.destinations, guardOf(opts));
      return {
        changes: await repairClaims(ok, opts.blocks, opts.system),
        summary: opts.versionB.summary,
        rejected,
        usage: { model: "", prompt: 0, completion: 0, ms: 0 },
        coverage_gaps: [],
      };
    }
  }
  return writeWithModel(opts);
}

/** The model writer: edits proposed block by block, following the page plan (used for a reviewer's note). */
async function writeWithModel(opts: ReworkOpts): Promise<{ changes: AppliedChange[]; summary: string; rejected: unknown[]; usage: LlmUsage; coverage_gaps: string[] }> {
  const sections = pageSections(opts.blocks);
  const byKey = new Map(sections.map((s) => [s.key, s]));
  const outline = sectionsForPrompt(sections, opts.blocks);
  const plan = opts.versionB.page_plan ?? [];
  const additions = opts.versionB.additions ?? [];
  const groups = plan.length ? sectionGroups(sections) : [sections];
  const whole = groups.length === 1;
  const usage: LlmUsage = { model: "", prompt: 0, completion: 0, ms: 0 };
  const add = (u: LlmUsage) => {
    usage.model ||= u.model;
    usage.prompt = (usage.prompt ?? 0) + (u.prompt ?? 0);
    usage.completion = (usage.completion ?? 0) + (u.completion ?? 0);
    usage.ms = Math.max(usage.ms, u.ms);
  };
  const partOf = (g: PageSection[]) => {
    const keys = new Set(g.map((s) => s.key));
    return { sections: g, plan: plan.filter((p) => keys.has(p.section)), additions: additions.filter((a) => keys.has(a.after ?? "") || (!byKey.has(a.after ?? "") && g === groups[groups.length - 1])), outline, byKey, whole };
  };
  const results = await Promise.allSettled(
    groups.map((g) => writePart(opts, { ...partOf(g), note: whole ? "Expect many edits, typically 15-40; the hero is only the start." : "Expect many edits in this part." }))
  );
  const errors = results.flatMap((r) => (r.status === "rejected" ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : []));
  const done = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!done.length) throw new Error(errors[0] ?? "the writer failed");
  done.forEach((r) => add(r.usage));
  let proposed = done.flatMap((r) => r.data.changes);
  const summary = done.map((r) => r.data.summary).filter(Boolean)[0] ?? "";
  let { ok, rejected } = validateChanges(proposed, opts.blocks, opts.destinations, guardOf(opts));

  // Coverage: one more call, for the plan items no edit carries out (including a part that failed).
  let gaps = coverageGaps(ok, plan, additions, sections);
  if (gaps.plan.length + gaps.additions.length) {
    const keys = new Set([...gaps.plan.map((p) => p.section), ...gaps.additions.map((a) => a.after ?? "")]);
    const gapSections = sections.filter((s) => keys.has(s.key));
    if (gapSections.length) {
      try {
        const r = await writePart(opts, {
          sections: gapSections,
          plan: gaps.plan,
          additions: gaps.additions,
          outline,
          byKey,
          whole: false,
          note: "These plan items were skipped: carry out each one now, and only these.",
        });
        add(r.usage);
        proposed = [...proposed, ...r.data.changes];
        ({ ok, rejected } = validateChanges(proposed, opts.blocks, opts.destinations, guardOf(opts)));
        gaps = coverageGaps(ok, plan, additions, sections);
      } catch {
        // the gaps stay reported
      }
    }
  }
  if (ok.length === 0) {
    throw new Error(`The model proposed no applicable edits (${[...errors, ...rejected.map((r) => r.reason)].join("; ")})`);
  }
  // The new promise always reaches the hero: when no edit carried it there, the rebuild's own headline and subhead go in.
  const hero = heroEdits(ok, opts.blocks, sections, opts.versionB);
  if (hero.length) ok = [...ok, ...validateChanges(hero, opts.blocks, opts.destinations, guardOf(opts)).ok];
  return { changes: await repairClaims(ok, opts.blocks, opts.system), summary, rejected, usage, coverage_gaps: gapText(gaps, byKey) };
}
