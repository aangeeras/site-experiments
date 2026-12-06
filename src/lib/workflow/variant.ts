import * as cheerio from "cheerio";
import type { Block } from "./blocks";
import type { Change } from "./schemas";
import type { Destinations } from "./destinations";
import { cleanCopy } from "./copy-clean";
import { siteChrome } from "./sections";

// Applying a variant is deterministic: the LLM proposes block-level edits, and
// this code applies them to the baseline HTML. No model ever writes HTML.

/** A validated edit. `href` and `added_id` belong to an added button (add_cta). */
export type AppliedChange = Change & {
  before: string;
  kind: Block["kind"];
  href?: string;
  added_id?: string;
  /** A section added after the others (not taking a fold's place): it borrows only the layout's frame and type. */
  fresh?: boolean;
  /** Labels for the section's buttons, by where they lead (a section carried from the analysis). */
  button_labels?: Record<string, string>;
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
export function liveText(c: Pick<Change, "op" | "after" | "pending_after" | "use_pending" | "body" | "bullets">): string {
  if (c.op === "add_section") return [c.after, c.body, ...(c.bullets ?? [])].filter(Boolean).join("\n");
  if (c.op === "remove_section") return "";
  return (c.use_pending && c.pending_after ? c.pending_after : c.after) ?? "";
}

export function validateChanges(
  changes: Change[],
  blocks: Block[],
  destinations: Destinations = {},
  /** The page today and the main button's block: a section holding that button is never removed. */
  guard?: { html: string; primaryCtaId: string | null }
): { ok: AppliedChange[]; rejected: Array<{ change: Change; reason: string }> } {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  let page: cheerio.CheerioAPI | null = null;
  const holdsMainButton = (headingId: string): boolean => {
    if (!guard?.html || !guard.primaryCtaId) return false;
    page ??= cheerio.load(guard.html);
    const el = page(`[data-xp-id="${headingId}"]`).first();
    if (!el.length) return false;
    const sel = `[data-xp-id="${guard.primaryCtaId}"]`;
    const run = sectionRun(page, el);
    return run.is(sel) || run.find(sel).length > 0;
  };
  const ok: AppliedChange[] = [];
  const rejected: Array<{ change: Change; reason: string }> = [];
  const touched = new Set<string>();
  // The site's own header (announcement bar, menu) sits before the page's main heading: not this page's copy.
  const header = siteChrome(blocks);
  const chrome = (b: Block) => header.has(b.id);
  // Button labels may repeat; any other line appears once, and never as a copy of a button label.
  const buttonLabels = new Set(changes.filter((c) => c.op === "cta" || c.op === "add_cta").map((c) => letters(cleanCopy(c.after))));
  const usedLines = new Map<string, string>();
  for (const raw of changes) {
    // No research codes, block ids or [NEEDS …] tags in text visitors read.
    const c: Change = {
      ...raw,
      after: cleanCopy(raw.after),
      pending_after: cleanCopy(raw.pending_after),
      body: cleanCopy(raw.body),
      bullets: raw.bullets?.map((x) => cleanCopy(x)).filter(Boolean),
    };
    const b = byId.get(c.block_id);
    if (!b) {
      rejected.push({ change: c, reason: `unknown block ${c.block_id}` });
      continue;
    }
    if (chrome(b)) {
      rejected.push({ change: c, reason: `block ${c.block_id} is the site's header or menu, not this page's copy` });
      continue;
    }
    const slot = slotProblem(c, b);
    if (slot) {
      rejected.push({ change: c, reason: slot });
      continue;
    }
    if ((c.op === "rewrite" || c.op === "add_section") && c.after) {
      const line = letters(c.after);
      if (c.op === "rewrite" && buttonLabels.has(line)) {
        rejected.push({ change: c, reason: `"${c.after}" is a button label; it can't also be ${b.kind} text` });
        continue;
      }
      const twin = usedLines.get(line);
      if (twin) {
        rejected.push({ change: c, reason: `same text as the edit to ${twin}; each line appears once` });
        continue;
      }
    }
    // One edit per block and kind; added buttons count per destination, added sections per headline.
    const key = `${c.op}:${c.block_id}${c.op === "add_cta" ? `:${c.destination ?? ""}` : c.op === "add_section" ? `:${c.after ?? ""}` : ""}`;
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
    if (c.op === "remove_section" && b.kind !== "heading") {
      rejected.push({ change: c, reason: `remove_section needs a section's heading, not ${b.kind} ${c.block_id}` });
      continue;
    }
    if (c.op === "remove_section" && holdsMainButton(c.block_id)) {
      rejected.push({ change: c, reason: `this section holds the main button [${guard?.primaryCtaId}]; rewrite it instead of removing it` });
      continue;
    }
    if (c.op === "add_section") {
      const t = c.target_block_id ? byId.get(c.target_block_id) : undefined;
      if (!t || t.kind !== "heading") {
        rejected.push({ change: c, reason: "add_section needs target_block_id: the heading of the section whose layout it reuses" });
        continue;
      }
      if (!c.after?.trim()) {
        rejected.push({ change: c, reason: "add_section needs a headline in after" });
        continue;
      }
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
    if ((c.op === "rewrite" || c.op === "add_section") && c.after) usedLines.set(letters(c.after), c.block_id);
    // Live copy never carries review flags; a pending claim only lives in pending_after.
    const after = c.after?.replace(FLAG, "").trim();
    const pending = c.pending_after?.replace(FLAG, "").trim();
    ok.push({
      ...c,
      after,
      pending_after: pending && pending !== after && c.op !== "move_before" ? pending : undefined,
      pending_claim: pending && pending !== after ? c.pending_claim : undefined,
      use_pending: undefined,
      before: c.op === "add_cta" || c.op === "visual_note" || c.op === "add_section" ? "" : b.text,
      kind: c.op === "add_cta" ? "cta" : c.op === "visual_note" ? "paragraph" : c.op === "add_section" ? "heading" : b.kind,
      ...(href ? { href } : {}),
    });
  }
  return { ok, rejected };
}

/** Words with a letter or digit in them: a dash between two phrases is not a word. */
const words = (x?: string) => (x ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
/** Letters and digits only: "Website enquiryJust now" and "Website enquiry – just now" are the same line. */
const letters = (x?: string) => (x ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * New text must fit the slot it goes into: a button keeps a button label, and a
 * short slot (a card title, a list item, a line inside an illustration such as
 * a chat bubble) can't take a paragraph. Without this the writer pours section
 * copy into whatever block is free, and the page stops reading as a page.
 */
export function slotProblem(c: Change, b: Block): string | null {
  if (c.op !== "rewrite" && c.op !== "cta") return null;
  if (b.kind === "cta" && c.op === "rewrite") return `block ${c.block_id} is a button: change its label with a "cta" edit`;
  // Changing only punctuation or spacing is not a new message.
  // (An edit carrying a pending claim may keep today's words as its safe text; it is judged by its claim text too.)
  const was = letters(b.text);
  const cosmetic = (t: string) => {
    const now = letters(t);
    if (now === was) return "only punctuation or spacing changed: not a real edit";
    return null;
  };
  const texts = [c.after, c.pending_after].filter((t): t is string => !!t);
  const verdicts = texts.map(cosmetic);
  if (texts.length && verdicts.every(Boolean)) return verdicts[0];
  const longest = Math.max(words(c.after), words(c.pending_after));
  if (b.kind === "cta" && longest > 6) return `a button label is at most 6 words (got ${longest})`;
  const today = words(b.text);
  // The page's main headline carries the new promise, and may run longer than today's.
  if (b.kind === "heading" && b.level === 1) return longest > 25 ? `the main headline is at most 25 words (got ${longest})` : null;
  if (today <= 10) {
    const limit = Math.max(14, today * 2 + 3);
    if (longest > limit) return `too long for its place: ${today} words today, at most ${limit} here (got ${longest})`;
  }
  return null;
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

/**
 * A whole section, from its heading: the <section> it opens, or, on a page
 * without section wrappers, the heading and everything after it up to the next
 * heading of the same or a higher level.
 */
function sectionRun($: cheerio.CheerioAPI, el: Sel): Sel {
  const m = movable(el);
  if (m.is("section") && !el.is("section")) return m;
  const lvl = Number(((el.get(0) as { tagName?: string } | undefined)?.tagName ?? "h2").replace(/\D/g, "")) || 2;
  // Main sections start at h1 or h2 (as in pageSections), so the hero's run ends at the first h2.
  const stop = Array.from({ length: Math.max(lvl, 2) }, (_, k) => `h${k + 1}`).join(",");
  const out = [el.get(0)!];
  // A section's run ends at the next main heading, or at a reviewer's marker for a removed section.
  for (let n = el.next(); n.length && !n.is(stop) && !n.find(stop).length && !n.is("[data-xp-note]"); n = n.next()) out.push(n.get(0)!);
  return $(out);
}

/**
 * Puts new words into an element without losing its inner markup: a button's
 * label usually sits in a styled <span> (or a <button> inside a link), so the
 * text goes into the deepest element that holds all of it.
 */
function setText($: cheerio.CheerioAPI, el: Sel, text: string) {
  const whole = el.text().replace(/\s+/g, " ").trim();
  let target = el;
  for (;;) {
    const next = target
      .children()
      .toArray()
      .find((k) => $(k).text().replace(/\s+/g, " ").trim() === whole);
    if (!next || !whole) break;
    target = $(next);
  }
  target.text(text);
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
    if (c.op === "add_cta" || c.op === "visual_note" || c.op === "remove_section" || c.op === "add_section") out.set(i, `b${++max}`);
  });
  return out;
}

const NOTE_STYLE =
  "border:2px dashed #94a3b8;border-radius:12px;padding:28px 20px;margin:16px 0;background:#f8fafc;color:#475569;font:14px/1.5 system-ui,sans-serif;text-align:center;";

/**
 * A new section built on an existing section's layout: its classes and
 * structure, with the new headline, body and bullets, and none of the template's
 * own text, ids or images (images become sample boxes for reviewers).
 */
const HEADS = "h1, h2, h3, h4, h5, h6";

/**
 * A bullet as a card's title and description: "Live transfer – the call moves
 * to a person" splits at the dash or colon. A quote, or a long line with no
 * natural title, is a description: it goes under the card's own title.
 */
export function splitBullet(b: string): { title?: string; body?: string } {
  const m = b.match(/^([^“"”:–—]{3,60}?)\s*(?:[–—]|:|\s-)\s+(.{12,})$/);
  if (m) return { title: m[1].trim(), body: m[2].trim() };
  if (/^[“"]/.test(b.trim()) || b.split(/\s+/).length > 14) return { body: b };
  return { title: b };
}

/** The section's buttons take the analysis's labels for where they lead (the page may link by a relative path). */
function relabel($: cheerio.CheerioAPI, sec: Sel, labels?: Record<string, string>) {
  if (!labels || !Object.keys(labels).length) return;
  const path = (h: string) => h.replace(/^https?:\/\/[^/]+/, "") || "/";
  sec.find("a[href]").each((_, a) => {
    const href = $(a).attr("href") ?? "";
    const hit = Object.entries(labels).find(([to]) => to === href || (href.startsWith("/") && path(to) === href));
    if (hit && $(a).text().trim()) setText($, $(a), hit[1]);
  });
}

/**
 * The words of a section replaced where they stand: its layout, pictures and
 * illustrations stay. The headline takes the main heading; the body goes right
 * under it; bullets take the card or step titles (each card keeps its own
 * illustration) or a plain list. Old titles and text that got no new words go,
 * and so do cards left without a title and buttons left without a label.
 */
/** A list item: a bullet's title in bold, then its description. */
function listItem($: cheerio.CheerioAPI, b: string, filled?: Set<unknown>): Sel {
  const li = $("<li></li>");
  const { title, body } = splitBullet(b);
  if (title && body) li.append($("<strong></strong>").text(title), $("<span></span>").text(` ${body}`));
  else li.text(b);
  filled?.add(li.get(0));
  return li;
}

function replaceWords($: cheerio.CheerioAPI, sec: Sel, c: AppliedChange, id: string): Sel {
  const filled = new Set<unknown>();
  const fill = (e: Sel, text: string) => {
    e.text(text);
    filled.add(e.get(0));
  };
  // A bullet into a card or step: its title, and its description in the paragraph under the title.
  // A quote keeps the card's own title above it, so it never stands alone.
  const placeBullet = (titleEl: Sel, b: string) => {
    const { title, body } = splitBullet(b);
    const desc = titleEl.nextAll("p").first();
    if (title && body && desc.length) {
      fill(titleEl, title);
      fill(desc, body);
    } else if (title && body) {
      // A card with no line under its title (an icon and a label): the description goes right under it.
      fill(titleEl, title);
      const line = $("<span></span>").attr("style", "display:block;margin-top:.35rem;font-size:.875em;opacity:.75;font-weight:400");
      titleEl.after(line);
      fill(line, body);
    } else if (!title && body && desc.length) {
      filled.add(titleEl.get(0));
      fill(desc, body);
    } else fill(titleEl, b);
  };
  const heads = sec.find(HEADS);
  const main = heads.first();
  if (main.length) fill(main, c.after ?? "");
  else {
    const h = $("<h2></h2>");
    sec.prepend(h);
    fill(h, c.after ?? "");
  }
  const top = filled.size ? $([...filled][0] as never) : sec.children().first();
  // Body: the paragraph that follows the main heading, or a new one right under it.
  if (c.body) {
    const next = top.nextAll("p").first();
    const near = next.length ? next : top.parent().children("p").first();
    if (near.length && !near.closest("li").length) fill(near, c.body);
    else {
      const p = $("<p></p>");
      const like = sec.find("p").first().attr("class");
      if (like) p.attr("class", like);
      top.after(p);
      fill(p, c.body);
    }
  }
  const bullets = c.bullets ?? [];
  // Cards: list items holding more than words (an icon, a title, a picture). Each bullet takes one card's title.
  const cards = sec
    .find("li")
    .filter((_, li) => $(li).children().length > 0 && !!$(li).text().trim() && !$(li).find("li").length && !$(li).find("button, [role=tab]").length)
    .toArray();
  const group = cards.length >= 2 ? cards.filter((li) => $(li).parent().is($(cards[0]).parent())) : [];
  // Cards that hold figures (certifications, stats) are facts about the product, not slots for new bullets.
  const cardGroup = group.filter((li) => /\d/.test($(li).text())).length * 2 >= group.length && group.length ? [] : group;
  if (bullets.length && cardGroup.length >= Math.min(2, bullets.length)) {
    cardGroup.forEach((li, k) => {
      const card = $(li);
      if (k >= bullets.length) {
        card.remove();
        return;
      }
      const title = card.find(HEADS).first().length ? card.find(HEADS).first() : card.find("p, span, strong").filter((_, e) => !!$(e).text().trim() && !$(e).children().length).first();
      if (title.length) placeBullet(title, bullets[k]);
      else fill(card, bullets[k]);
    });
    if (bullets.length > cardGroup.length) {
      const last = $(cardGroup[cardGroup.length - 1]);
      for (const b of bullets.slice(cardGroup.length)) {
        const li = last.clone();
        const t = li.find(HEADS).first().length ? li.find(HEADS).first() : li.find("p, span, strong").filter((_, e) => !!$(e).text().trim() && !$(e).children().length).first();
        if (t.length) fill(t, b);
        else fill(li, b);
        last.parent().append(li);
      }
    }
  } else if (bullets.length) {
    const subs = heads.slice(1).filter((_, h) => !filled.has(h));
    const plainList = sec
      .find("ul, ol")
      .filter((_, l) => $(l).children("li").length > 0 && $(l).children("li").toArray().every((li) => !$(li).find(`${HEADS}, img, svg, p, div`).length))
      .first();
    if (subs.length >= Math.min(bullets.length, 2) && subs.length) {
      subs.each((k, h) => {
        if (k < bullets.length) placeBullet($(h), bullets[k]);
      });
      if (subs.length < bullets.length) {
        const ul = $("<ul></ul>");
        for (const b of bullets.slice(subs.length)) {
          const li = $("<li></li>");
          fill(li, b);
          ul.append(li);
        }
        $(subs.get(subs.length - 1)!).parent().append(ul);
      }
    } else if (plainList.length) {
      const item = plainList.children("li").first().clone();
      plainList.children("li").remove();
      for (const b of bullets) {
        const li = item.clone();
        fill(li, b);
        plainList.append(li);
      }
    } else {
      const anchor = filled.size ? $([...filled].pop() as never) : top;
      const ul = $("<ul></ul>");
      ul.attr("style", "display:grid;gap:.75rem;margin-top:1rem");
      for (const b of bullets) ul.append(listItem($, b, filled));
      anchor.after(ul);
    }
  }
  const holds = (e: Sel) => filled.has(e.get(0)) || [...filled].some((f) => e.find(f as never).length > 0);
  // Old titles with no new words go, with the text that belongs to them; a card left without a title goes whole.
  sec.find(HEADS).each((_, h) => {
    const e = $(h);
    if (filled.has(h) || !e.parent().length) return;
    const card = e.closest("li");
    if (card.length && sec.find(card.get(0) as never).length && !holds(card)) {
      card.remove();
      return;
    }
    let n = e.next();
    while (n.length && !n.is(HEADS) && !holds(n)) {
      const nx = n.next();
      if (n.is("p, ul, ol")) n.remove();
      n = nx;
    }
    e.remove();
  });
  // Old text right beside new text (an old card body, an old intro line) goes; words inside illustrations stay.
  const besideFilled = (n: unknown) => [$(n as never).parent(), $(n as never).parent().parent()].some((a) => a.length && holds(a));
  sec.find("p, li").each((_, n) => {
    const e = $(n);
    if (!e.parent().length || holds(e)) return;
    if (e.is("li") && !e.parent().children().toArray().some((x) => filled.has(x))) return;
    if (besideFilled(n)) e.remove();
  });
  // Buttons and links left with no label.
  sec.find("a, button").each((_, n) => {
    const e = $(n);
    if (!e.text().trim() && !e.find("img, svg").length) e.remove();
  });
  relabel($, sec, c.button_labels);
  sec.attr("data-xp-id", id);
  sec.attr("data-xp-added", "1");
  sec.attr("data-xp-changed", "1");
  return sec;
}

/**
 * A new section in the layout of an existing one. inPlace: it replaces that
 * section, so its pictures and illustrations stay and only its words change.
 * Otherwise (a section added after the others) it borrows only the section's
 * frame and type styles: its heading and intro paragraph, then a list for the
 * bullets; the pictures, cards and illustrations belong to the section they
 * came from and stay there.
 */
function newSection($: cheerio.CheerioAPI, template: Sel, c: AppliedChange, id: string, inPlace = false): Sel {
  const isSection = template.length === 1 && (template.is("section") || template.find("[data-xp-id]").length > 1);
  const sec: Sel = isSection ? template.clone() : $("<section></section>").append(template.length > 1 ? template.clone() : []);
  sec.find("[data-xp-id]").addBack().removeAttr("data-xp-id").removeAttr("data-xp-changed").removeAttr("data-xp-moved").removeAttr("data-xp-added");
  sec.find("[id]").addBack().removeAttr("id");
  if (inPlace) return replaceWords($, sec, c, id);

  let head: Sel = sec.find(HEADS).first();
  const intro = head.length ? (head.nextAll("p").first().length ? head.nextAll("p").first() : head.parent().children("p").first()) : $();
  const introClass = intro.attr("class") ?? sec.find("p").first().attr("class");
  const keep = [head, intro].filter((k) => k.length).map((k) => k.get(0)!);
  // Everything that neither is, holds, nor sits inside the heading or intro goes.
  sec
    .find("*")
    .toArray()
    .reverse()
    .forEach((n) => {
      if (keep.some((k) => k === n || cheerio.contains(n as never, k as never) || cheerio.contains(k as never, n as never))) return;
      $(n).remove();
    });
  if (!head.length) {
    head = $("<h2></h2>");
    sec.prepend(head);
  }
  head.text(c.after ?? "");
  let last: Sel = head;
  if (c.body) {
    const p = intro.length ? intro : $("<p></p>");
    if (!intro.length) {
      if (introClass) p.attr("class", introClass);
      head.after(p);
    }
    p.text(c.body);
    last = p;
  } else if (intro.length) intro.remove();
  const bullets = c.bullets ?? [];
  if (bullets.length) {
    const ul = $("<ul></ul>");
    ul.attr("style", "list-style:disc;padding-left:1.25rem;margin:1rem auto 0;max-width:42rem;text-align:left;display:grid;gap:.5rem");
    for (const b of bullets) {
      const li = listItem($, b);
      if (introClass) li.attr("class", introClass);
      ul.append(li);
    }
    last.after(ul);
  }
  sec.attr("style", `${sec.attr("style") ?? ""};padding-top:3rem;padding-bottom:3rem`.replace(/^;/, ""));
  sec.attr("data-xp-id", id);
  sec.attr("data-xp-added", "1");
  sec.attr("data-xp-changed", "1");
  return sec;
}

export function applyChanges(baselineHtml: string, changes: AppliedChange[]): string {
  const added = addedCtaIds(baselineHtml, changes);
  const $ = cheerio.load(baselineHtml);
  // New sections take the layout of their template as it is today, before any edit moves or removes it.
  const built = new Map<number, Sel>();
  // A new section whose layout section is removed in the same version takes that section's place.
  const removedHeads = new Set(changes.filter((c) => c.op === "remove_section").map((c) => c.block_id));
  const replacedHeads = new Set(changes.filter((c) => c.op === "add_section" && !c.fresh && c.target_block_id && removedHeads.has(c.target_block_id)).map((c) => c.target_block_id!));
  for (const [i, c] of changes.entries()) {
    const target = c.op === "add_section" && c.target_block_id ? $(`[data-xp-id="${c.target_block_id}"]`).first() : null;
    if (target?.length) built.set(i, newSection($, sectionRun($, target), c, added.get(i)!, !c.fresh && removedHeads.has(c.target_block_id!)));
  }
  for (const [i, c] of changes.entries()) {
    const el = $(`[data-xp-id="${c.block_id}"]`).first();
    if (!el.length) continue;
    if (c.op === "add_cta" && c.href) {
      // A new button to an existing destination, styled like the page's own
      // button to that place when there is one.
      // The page may link there by a relative path ("/contact-us") or the full address.
      const same = (h?: string) => !!h && (h === c.href || (h.startsWith("/") && !!c.href && c.href.replace(/^https?:\/\/[^/]+/, "") === h));
      const links = $("a[href]").toArray().filter((a) => same($(a).attr("href")));
      // Prefer one that looks like a button (styled, or holding a <button>) over a plain text link.
      const model = $(links.find((a) => $(a).find("button").length || /rounded|btn|button/.test($(a).attr("class") ?? "")) ?? links[0]);
      const btn = links.length ? model.clone() : el.is("a") ? el.clone() : $('<a class="btn"></a>');
      btn.find("[data-xp-id]").removeAttr("data-xp-id");
      btn.find("[id]").removeAttr("id");
      btn.attr("href", c.href);
      btn.attr("data-xp-id", added.get(i)!);
      btn.attr("data-xp-added", "1");
      btn.attr("data-xp-changed", "1");
      btn.removeAttr("id");
      setText($, btn, liveText(c));
      el.after(btn);
      continue;
    }
    if (c.op === "remove_section") {
      // The whole section goes; reviewers see a slim marker where it was, unless a new section took its place.
      const sec = sectionRun($, el);
      if (replacedHeads.has(c.block_id)) {
        sec.remove();
        continue;
      }
      const marker = $("<div></div>");
      marker.attr("data-xp-id", added.get(i)!);
      marker.attr("data-xp-note", "1");
      marker.attr("data-xp-changed", "1");
      marker.attr("style", NOTE_STYLE + "padding:10px 16px;text-align:left");
      marker.text(`Removed in this version: “${c.before.slice(0, 80)}”`);
      sec.first().before(marker);
      sec.remove();
      continue;
    }
    if (c.op === "add_section") {
      const sec = built.get(i);
      if (sec) sectionRun($, el).last().after(sec);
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
      box.attr("style", NOTE_STYLE);
      box.text(`Sample image: ${c.after ?? ""}`);
      el.after(box);
      continue;
    }
    if (c.op === "rewrite" || c.op === "cta") {
      // Replace text but keep the element (and its href/attributes): the CTA
      // destination never changes, which the functional check asserts.
      setText($, el, liveText(c));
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
