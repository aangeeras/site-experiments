import type { Block } from "./blocks";
import type { Change } from "./schemas";
import type { Destinations } from "./destinations";
import { pageSections, type PageSection } from "./sections";
import type { Rebuild } from "./teardown/schemas";

// Version B or C carried onto the live page, without a second model call.
//
// The analysis (the rebuild) already wrote the whole new page: a hero and,
// in order, every section with its headline, body, bullets and button. Asking
// a model to squeeze that page into the old page's boxes lost most of it:
// copy that didn't fit a box was refused, and what got through was half old,
// half new. Here code puts each rebuilt section into the page in order:
//
//   - the hero keeps its layout and takes the new headline, subhead and button;
//   - every other fold the plan doesn't cut takes the next rebuilt section, in
//     the analysis's order, in that fold's own layout (its pictures and
//     illustrations stay; only the words change);
//   - folds the plan cuts, and folds left over once the analysis's sections
//     run out, are removed;
//   - rebuilt sections left over once the folds run out are added after the
//     last fold, in its layout.
//
// Claims are handled downstream as for any edit (repairClaims, then the claims
// check), so nothing here goes live without the usual checks and approval.

type RebuildOk = Extract<Rebuild, { status: "ok" }>;
export type ComposedChange = Change & { button_labels?: Record<string, string>; fresh?: boolean };

/** "Headline: …\nBody: …\nBullets:\n- …\nCTA: …\nProof: …" as parts. FAQ "Q:/A:" pairs become bullets. */
export function parseSectionCopy(copy: string): { headline?: string; subhead?: string; body?: string; bullets: string[]; cta?: string; proof?: string } {
  const out: Record<string, string> = {};
  const bullets: string[] = [];
  let cur = "";
  let question = "";
  for (const raw of copy.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const qa = line.match(/^(Q|A):\s*(.*)$/);
    if (qa) {
      if (qa[1] === "Q") question = qa[2];
      else if (question) {
        bullets.push(`${question.replace(/[–—:]\s*$/, "").trim()} – ${qa[2]}`.trim());
        question = "";
      }
      continue;
    }
    const m = line.match(/^(Headline|Subhead|Sub-head|Body|Bullets|CTA|Proof|Quote):\s*(.*)$/i);
    if (m) {
      cur = m[1].toLowerCase().replace("sub-head", "subhead").replace("quote", "proof");
      // "Bullets: Budget; BHK; Locality" on one line.
      if (cur === "bullets" && m[2]) bullets.push(...m[2].split(/\s*[;•]\s*/).filter(Boolean));
      else if (m[2]) out[cur] = out[cur] ? `${out[cur]} ${m[2]}` : m[2];
      continue;
    }
    if (line.startsWith("- ") || line.startsWith("• ") || cur === "bullets") {
      bullets.push(line.replace(/^[-•]\s*/, ""));
      continue;
    }
    const key = cur || "body";
    out[key] = out[key] ? `${out[key]} ${line}` : line;
  }
  if (question) bullets.push(question);
  return { ...out, bullets: bullets.filter(Boolean).slice(0, 6) };
}

const isHero = (name: string) => /\bhero\b/i.test(name);

export function composeFromRebuild(opts: {
  blocks: Block[];
  rebuild: Pick<RebuildOk, "sections" | "hero" | "page_plan" | "cta_plan">;
  destinations: Destinations;
  primaryCtaId: string | null;
}): ComposedChange[] {
  const { blocks, rebuild } = opts;
  const sections = pageSections(blocks);
  if (!sections.length || !rebuild.sections?.length) return [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const labels: Record<string, string> = {};
  const platform = rebuild.cta_plan?.platform_label?.trim();
  const sales = rebuild.cta_plan?.sales_label?.trim();
  if (opts.destinations.platform && platform) labels[opts.destinations.platform.href] = platform;
  if (opts.destinations.sales && sales) labels[opts.destinations.sales.href] = sales;

  const out: ComposedChange[] = [];
  const hero = sections[0];
  // The analysis's sections in its own order (hero, motivation, value, anxiety, climax, …); the hero goes to the hero.
  const heroAt = Math.max(0, rebuild.sections.findIndex((s) => isHero(s.name)));
  const rest = rebuild.sections.filter((_, i) => i !== heroAt);
  const heroCopy = parseSectionCopy(rebuild.sections[heroAt].copy);

  // The hero: new promise, subhead and buttons, in the hero's own layout.
  if (hero.heading_id) {
    out.push({ block_id: hero.heading_id, op: "rewrite", after: rebuild.hero.headline, rationale: "The new promise (UVP) from the analysis" });
    const sub = hero.block_ids.map((id) => byId.get(id)!).find((b) => b.kind === "paragraph");
    const subhead = rebuild.hero.subhead || heroCopy.subhead;
    if (sub && subhead) out.push({ block_id: sub.id, op: "rewrite", after: subhead, rationale: "The new promise's subhead from the analysis" });
    const main = opts.primaryCtaId && hero.block_ids.includes(opts.primaryCtaId) ? opts.primaryCtaId : hero.block_ids.find((id) => byId.get(id)?.kind === "cta");
    if (main && platform && platform !== byId.get(main)?.text.trim()) out.push({ block_id: main, op: "cta", after: platform, rationale: "Main button, as the analysis planned" });
    if (main && sales && opts.destinations.sales && !hero.block_ids.some((id) => byId.get(id)?.href === opts.destinations.sales!.href)) {
      out.push({ block_id: main, op: "add_cta", destination: "sales", after: sales, rationale: "Sales button, as the analysis planned" });
    }
  }

  // Every other fold, in page order: cut, or replaced by the next section of the analysis.
  const plan = new Map((rebuild.page_plan ?? []).map((p) => [p.section, p]));
  const folds = sections.slice(1).filter((s) => !!s.heading_id);
  const kept: PageSection[] = [];
  for (const s of folds) {
    if (plan.get(s.key)?.decision === "cut") out.push({ block_id: s.heading_id!, op: "remove_section", rationale: plan.get(s.key)?.note || "Cut in the analysis's plan" });
    else kept.push(s);
  }
  const section = (anchor: string, template: string, src: (typeof rest)[number], oldHeading: string): ComposedChange => {
    const c = parseSectionCopy(src.copy);
    const body = [c.subhead, c.body, c.proof].filter(Boolean).join(" ");
    return {
      block_id: anchor,
      op: "add_section",
      target_block_id: template,
      after: c.headline || oldHeading,
      body: body || undefined,
      bullets: c.bullets,
      rationale: `${src.name}, from the analysis`,
      button_labels: labels,
    };
  };
  // Rebuilt sections with no fold left go after the last fold, in its layout. Each is placed right after
  // that fold's old run before the fold itself is replaced, so they are listed last-first.
  const lastAt = Math.min(kept.length, rest.length) - 1;
  const extras = rest.slice(kept.length);
  kept.forEach((s, i) => {
    const src = rest[i];
    if (!src) {
      out.push({ block_id: s.heading_id!, op: "remove_section", rationale: "No part of the analysis's page goes here" });
      return;
    }
    if (i === lastAt) for (const x of [...extras].reverse()) out.push({ ...section(s.heading_id!, s.heading_id!, x, x.name), fresh: true });
    out.push(section(s.heading_id!, s.heading_id!, src, s.heading));
    out.push({ block_id: s.heading_id!, op: "remove_section", rationale: `Replaced by "${src.name}"` });
  });
  if (lastAt < 0 && hero.heading_id) for (const x of [...extras].reverse()) out.push({ ...section(hero.heading_id, hero.heading_id, x, x.name), fresh: true });

  // Buttons outside the replaced folds (a closing banner, say) take the analysis's labels too.
  // Elsewhere on the page (a closing banner, say), copies of the main button take its new label;
  // other links (a footer's "Contact Us") are left as they are.
  const main = opts.primaryCtaId ? byId.get(opts.primaryCtaId) : undefined;
  const done = new Set(out.filter((c) => c.op === "cta").map((c) => c.block_id));
  const replacedFolds = kept.slice(0, Math.min(kept.length, rest.length));
  const inReplaced = new Set(replacedFolds.slice(0, -1).flatMap((s) => s.block_ids));
  if (main && platform)
    for (const b of blocks) {
      if (b.kind !== "cta" || b.nav || done.has(b.id) || inReplaced.has(b.id) || hero.block_ids.includes(b.id)) continue;
      if (b.href === main.href && b.text.trim().toLowerCase() === main.text.trim().toLowerCase()) out.push({ block_id: b.id, op: "cta", after: platform, rationale: "Main button, as the analysis planned" });
    }
  return out;
}
