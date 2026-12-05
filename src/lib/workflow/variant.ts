import * as cheerio from "cheerio";
import type { Block } from "./blocks";
import type { Change } from "./schemas";

// Applying a variant is deterministic: the LLM proposes block-level edits, and
// this code applies them to the baseline HTML. No model ever writes HTML.

export type AppliedChange = Change & { before: string; kind: Block["kind"] };

export function validateChanges(changes: Change[], blocks: Block[]): { ok: AppliedChange[]; rejected: Array<{ change: Change; reason: string }> } {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const ok: AppliedChange[] = [];
  const rejected: Array<{ change: Change; reason: string }> = [];
  const touched = new Set<string>();
  for (const c of changes) {
    const b = byId.get(c.block_id);
    if (!b) {
      rejected.push({ change: c, reason: `unknown block ${c.block_id}` });
      continue;
    }
    if (touched.has(`${c.op}:${c.block_id}`)) {
      rejected.push({ change: c, reason: "duplicate edit for block" });
      continue;
    }
    if ((c.op === "rewrite" || c.op === "cta") && !c.after?.trim()) {
      rejected.push({ change: c, reason: "empty replacement text" });
      continue;
    }
    if (c.op === "cta" && b.kind !== "cta") {
      rejected.push({ change: c, reason: `block ${c.block_id} is not a CTA` });
      continue;
    }
    if (c.op === "move_before" && (!c.target_block_id || !byId.has(c.target_block_id) || c.target_block_id === c.block_id)) {
      rejected.push({ change: c, reason: "move_before needs a different, existing target_block_id" });
      continue;
    }
    touched.add(`${c.op}:${c.block_id}`);
    ok.push({ ...c, after: c.after?.trim(), before: b.text, kind: b.kind });
  }
  return { ok, rejected };
}

/** Moving a block moves its nearest "section-ish" wrapper when the block is a
 *  heading, so a heading travels with its content. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sel = cheerio.Cheerio<any>;
function movable(el: Sel): Sel {
  const section = el.closest("section");
  if (section.length && section.find("[data-xp-id]").first().is(el)) return section;
  return el;
}

export function applyChanges(baselineHtml: string, changes: AppliedChange[]): string {
  const $ = cheerio.load(baselineHtml);
  for (const c of changes) {
    const el = $(`[data-xp-id="${c.block_id}"]`).first();
    if (!el.length) continue;
    if (c.op === "rewrite" || c.op === "cta") {
      // Replace text but keep the element (and its href/attributes): the CTA
      // destination never changes, which the functional check asserts.
      el.text(c.after ?? "");
      el.attr("data-xp-changed", "1");
    } else if (c.op === "move_before" && c.target_block_id) {
      const target = $(`[data-xp-id="${c.target_block_id}"]`).first();
      if (!target.length) continue;
      const src = movable(el);
      const dst = movable(target);
      if (src.find(dst).length || dst.find(src).length) continue; // never nest into itself
      dst.before(src);
      el.attr("data-xp-moved", "1");
    }
  }
  return $.html();
}
