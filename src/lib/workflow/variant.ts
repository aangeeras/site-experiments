import * as cheerio from "cheerio";
import type { Block } from "./blocks";
import type { Change } from "./schemas";
import type { Destinations } from "./destinations";

// Applying a variant is deterministic: the LLM proposes block-level edits, and
// this code applies them to the baseline HTML. No model ever writes HTML.

/** A validated edit. `href` and `added_id` belong to an added button (add_cta). */
export type AppliedChange = Change & {
  before: string;
  kind: Block["kind"];
  href?: string;
  added_id?: string;
  /** Who confirmed a pending claim, and when (reviewer action, before approval). */
  confirmed_by?: string;
  confirmed_at?: string;
};

/** Records each added button's id on its edit, so previews can highlight it. */
export function withAddedIds(baselineHtml: string, changes: AppliedChange[]): AppliedChange[] {
  const ids = addedCtaIds(baselineHtml, changes);
  return changes.map((c, i) => (ids.has(i) ? { ...c, added_id: ids.get(i) } : c));
}

const FLAG = /\s*\[NEEDS (?:PROOF|PRODUCT CONFIRMATION):[^\]]*\]/gi;

/** The text a change puts on the page: the safe text, or the pending one once a reviewer confirmed it. */
export function liveText(c: Pick<Change, "after" | "pending_after" | "use_pending">): string {
  return (c.use_pending && c.pending_after ? c.pending_after : c.after) ?? "";
}

export function validateChanges(
  changes: Change[],
  blocks: Block[],
  destinations: Destinations = {}
): { ok: AppliedChange[]; rejected: Array<{ change: Change; reason: string }> } {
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
    // One edit per block and kind; added buttons count per destination.
    const key = `${c.op}:${c.block_id}${c.op === "add_cta" ? `:${c.destination ?? ""}` : ""}`;
    if (touched.has(key)) {
      rejected.push({ change: c, reason: "duplicate edit for block" });
      continue;
    }
    if ((c.op === "rewrite" || c.op === "cta" || c.op === "visual_note") && !c.after?.trim()) {
      rejected.push({ change: c, reason: "empty replacement text" });
      continue;
    }
    // An edit that puts back the same text is not a change (unless it carries a pending claim).
    const same = (x?: string) => (x ?? "").replace(/\s+/g, " ").trim().toLowerCase() === b.text.replace(/\s+/g, " ").trim().toLowerCase();
    if ((c.op === "rewrite" || c.op === "cta") && same(c.after) && (!c.pending_after || same(c.pending_after))) {
      rejected.push({ change: c, reason: "no change: same text as the current page" });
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
    let href: string | undefined;
    if (c.op === "add_cta") {
      const dest = c.destination ? destinations[c.destination] : undefined;
      if (!dest) {
        rejected.push({ change: c, reason: `add_cta needs a destination this page has (${Object.keys(destinations).join(", ") || "none"})` });
        continue;
      }
      if (!c.after?.trim()) {
        rejected.push({ change: c, reason: "empty button label" });
        continue;
      }
      href = dest.href;
    }
    touched.add(key);
    // Live copy never carries review flags; a pending claim only lives in pending_after.
    const after = c.after?.replace(FLAG, "").trim();
    const pending = c.pending_after?.replace(FLAG, "").trim();
    ok.push({
      ...c,
      after,
      pending_after: pending && pending !== after && c.op !== "move_before" ? pending : undefined,
      pending_claim: pending && pending !== after ? c.pending_claim : undefined,
      use_pending: undefined,
      before: c.op === "add_cta" || c.op === "visual_note" ? "" : b.text,
      kind: c.op === "add_cta" ? "cta" : c.op === "visual_note" ? "paragraph" : b.kind,
      ...(href ? { href } : {}),
    });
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

/** The id an added button gets: above every id on the page, in order of the edits. */
export function addedCtaIds(baselineHtml: string, changes: AppliedChange[]): Map<number, string> {
  const $ = cheerio.load(baselineHtml);
  let max = 0;
  $("[data-xp-id]").each((_, el) => {
    max = Math.max(max, Number(($(el).attr("data-xp-id") ?? "").replace(/\D/g, "")) || 0);
  });
  const out = new Map<number, string>();
  changes.forEach((c, i) => {
    if (c.op === "add_cta" || c.op === "visual_note") out.set(i, `b${++max}`);
  });
  return out;
}

export function applyChanges(baselineHtml: string, changes: AppliedChange[]): string {
  const added = addedCtaIds(baselineHtml, changes);
  const $ = cheerio.load(baselineHtml);
  for (const [i, c] of changes.entries()) {
    const el = $(`[data-xp-id="${c.block_id}"]`).first();
    if (!el.length) continue;
    if (c.op === "add_cta" && c.href) {
      // A new button to an existing destination, styled like the page's own
      // button to that place when there is one.
      const model = $(`a[href="${c.href.replace(/"/g, '\\"')}"]`).first();
      const btn = model.length ? model.clone() : $('<a class="btn"></a>');
      btn.find("*").remove();
      btn.attr("href", c.href);
      btn.attr("data-xp-id", added.get(i)!);
      btn.attr("data-xp-added", "1");
      btn.attr("data-xp-changed", "1");
      btn.removeAttr("id");
      btn.text(liveText(c));
      el.after(btn);
      continue;
    }
    if (c.op === "visual_note") {
      // A sample box where the section needs a different image. Reviewers see
      // it in previews; live test pages remove it (renderArm with track).
      const box = $("<div></div>");
      box.attr("data-xp-id", added.get(i)!);
      box.attr("data-xp-note", "1");
      box.attr("data-xp-added", "1");
      box.attr("data-xp-changed", "1");
      box.attr(
        "style",
        "border:2px dashed #94a3b8;border-radius:12px;padding:28px 20px;margin:16px 0;background:#f8fafc;color:#475569;font:14px/1.5 system-ui,sans-serif;text-align:center"
      );
      box.text(`Sample image: ${c.after ?? ""}`);
      el.after(box);
      continue;
    }
    if (c.op === "rewrite" || c.op === "cta") {
      // Replace text but keep the element (and its href/attributes): the CTA
      // destination never changes, which the functional check asserts.
      el.text(liveText(c));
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
