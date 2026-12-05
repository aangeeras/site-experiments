import * as cheerio from "cheerio";

// Every input (URL, HTML file, text file, screenshot) is normalized to the same
// shape: a baseline HTML page whose content elements carry stable `data-xp-id`
// attributes, plus a flat list of those blocks. Variants are expressed as edits
// to blocks by id, so they apply deterministically and diff cleanly.

export type BlockKind = "heading" | "paragraph" | "cta" | "list_item" | "quote";

export type Block = {
  id: string;
  kind: BlockKind;
  text: string;
  tag: string;
  level?: number; // heading level
  href?: string; // CTAs
  nav?: boolean; // CTA sits in the site header/nav
  order: number;
};

const SELECTOR = "h1,h2,h3,h4,p,li,blockquote,a,button";
const ACTION_WORDS =
  /\b(get started|sign up|start|try|book|request|demo|contact|buy|subscribe|join|download|talk to|schedule|free trial|get a quote|register|build)\b/i;
const MAX_BLOCKS = 250;

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function isCta(el: cheerio.Cheerio<never>, tag: string, text: string): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = el as unknown as cheerio.Cheerio<any>;
  // Menu toggles and disclosure buttons are navigation, not calls to action.
  if (e.is('[aria-haspopup], [aria-expanded], [aria-controls], [aria-selected], [role="tab"], [role="menuitem"]')) return false;
  if (tag === "button") {
    if (text.length === 0 || text.length > 60) return false;
    const inNav = e.closest("nav, header").length > 0;
    return !inNav || ACTION_WORDS.test(text);
  }
  if (tag !== "a") return false;
  const cls = `${el.attr("class") ?? ""} ${el.attr("role") ?? ""}`.toLowerCase();
  const looksButton = /btn|button|cta/.test(cls);
  return text.length > 0 && text.length <= 60 && (looksButton || ACTION_WORDS.test(text));
}

/**
 * Tags content blocks in `html` with data-xp-id (keeping any existing ids, so
 * re-extracting a page we already tagged is stable) and returns both.
 */
export function extractBlocks(html: string, baseUrl?: string): { html: string; blocks: Block[] } {
  const $ = cheerio.load(html);
  // Captured pages are served from the app's origin, so strip anything that
  // can run code: scripts, embeds, inline handlers, javascript: URLs. The
  // sandbox route also sends a nonce-only CSP as a second layer.
  $("script, noscript, template, iframe, object, embed, frame, frameset").remove();
  $("meta[http-equiv]").remove();
  $("*").each((_, node) => {
    const attribs = (node as { attribs?: Record<string, string> }).attribs ?? {};
    for (const name of Object.keys(attribs)) {
      const v = attribs[name] ?? "";
      if (/^on/i.test(name) || (/^(href|src|action|formaction|xlink:href)$/i.test(name) && /^\s*(javascript|vbscript|data:text\/html)/i.test(v))) {
        $(node).removeAttr(name);
      }
    }
  });
  if (baseUrl && $("head base").length === 0) {
    $("head").prepend(`<base href="${baseUrl.replace(/"/g, "&quot;")}">`);
  }

  const blocks: Block[] = [];
  // New ids start above every id already in the document, so re-extracting a
  // page that was edited (e.g. a button added) can never produce duplicates.
  let n = 0;
  $("[data-xp-id]").each((_, el) => {
    n = Math.max(n, Number(($(el).attr("data-xp-id") ?? "").replace(/\D/g, "")) || 0);
  });
  $(SELECTOR).each((_, node) => {
    if (blocks.length >= MAX_BLOCKS) return false;
    const el = $(node);
    const tag = (node as { tagName?: string }).tagName?.toLowerCase() ?? "";
    // Skip containers whose text is already covered by nested text blocks.
    if (tag !== "a" && tag !== "button" && el.find("h1,h2,h3,h4,p,li,blockquote").length > 0) return;
    if (el.closest("nav, footer, header nav").length > 0 && tag !== "a" && tag !== "button") return;
    const text = clean(el.text());
    if (!text) return;
    // A paragraph/list item that only wraps a link or button: the inner
    // element is the block, not the wrapper.
    if (tag !== "a" && tag !== "button") {
      const inner = el.find("a, button");
      if (inner.length === 1 && clean(inner.text()) === text) return;
    }

    let kind: BlockKind;
    if (/^h[1-4]$/.test(tag)) kind = "heading";
    else if (tag === "a" || tag === "button") {
      if (!isCta(el as never, tag, text)) return;
      kind = "cta";
    } else if (tag === "li") kind = "list_item";
    else if (tag === "blockquote") kind = "quote";
    else kind = "paragraph";

    let id = el.attr("data-xp-id");
    if (!id) {
      id = `b${++n}`;
      el.attr("data-xp-id", id);
    } else {
      n = Math.max(n, Number(id.replace(/\D/g, "")) || n);
    }
    blocks.push({
      id,
      kind,
      text: text.slice(0, 1200),
      tag,
      level: kind === "heading" ? Number(tag[1]) : undefined,
      href: tag === "a" ? el.attr("href") ?? undefined : undefined,
      nav: kind === "cta" && el.closest("nav, header").length > 0 ? true : undefined,
      order: blocks.length,
    });
  });

  return { html: $.html(), blocks };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Builds a plain, readable page from blocks: used for text-file and
 *  screenshot inputs, which have no HTML of their own. */
export function pageFromBlocks(
  blocks: Array<Pick<Block, "kind" | "text"> & { level?: number; href?: string }>,
  opts: { title: string; banner?: string }
): string {
  const body = blocks
    .map((b) => {
      const t = esc(b.text);
      switch (b.kind) {
        case "heading": {
          const l = Math.min(Math.max(b.level ?? 2, 1), 4);
          return `<h${l}>${t}</h${l}>`;
        }
        case "cta":
          return `<p><a class="btn" href="${esc(b.href ?? "#convert")}">${t}</a></p>`;
        case "list_item":
          return `<ul><li>${t}</li></ul>`;
        case "quote":
          return `<blockquote>${t}</blockquote>`;
        default:
          return `<p>${t}</p>`;
      }
    })
    .join("\n");
  const banner = opts.banner
    ? `<div class="xp-banner">${esc(opts.banner)}</div>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(opts.title)}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:0 auto;padding:32px 16px;line-height:1.55;color:#1a1a1a;background:#fff}
h1{font-size:2.2rem;line-height:1.15}h2{margin-top:2rem}
.btn{display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600}
blockquote{border-left:3px solid #ddd;margin:1rem 0;padding-left:1rem;color:#444}
ul{padding-left:1.2rem;margin:.25rem 0}
.xp-banner{font:12px/1.4 ui-monospace,monospace;background:#fff7d6;border:1px solid #f0d77a;padding:6px 10px;border-radius:6px;margin-bottom:20px}
</style></head><body>
${banner}
${body}
</body></html>`;
}

/** A short line that starts like a button label ("Book a demo", "Get started →"). */
const ACTION_LINE =
  /^[[(<]?\s*(get started|get|start|try|book|request|sign up|signup|join|contact|talk to|schedule|download|buy|subscribe|register|apply|claim|see pricing|watch)\b/i;

/** Splits plain text into blocks: markdown-ish headings, bullets, CTAs written
 *  as [Label](url), "CTA: Label" or a short action line, the rest as paragraphs. */
export function textToBlocks(text: string) {
  const out: Array<{ kind: BlockKind; text: string; level?: number; href?: string }> = [];
  for (const raw of text.replace(/\r/g, "").split(/\n{1,}/)) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const link = line.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    const cta = line.match(/^cta:\s*(.+)$/i);
    if (h) out.push({ kind: "heading", text: h[2], level: h[1].length });
    else if (link) out.push({ kind: "cta", text: link[1], href: link[2] });
    else if (cta) out.push({ kind: "cta", text: cta[1], href: "#convert" });
    else if (line.length <= 40 && ACTION_LINE.test(line))
      out.push({ kind: "cta", text: line.replace(/^[[(<]+|[\])>→»]+$/g, "").trim(), href: "#convert" });
    else if (/^[-*•]\s+/.test(line)) out.push({ kind: "list_item", text: line.replace(/^[-*•]\s+/, "") });
    else out.push({ kind: out.length === 0 ? "heading" : "paragraph", text: line, level: out.length === 0 ? 1 : undefined });
  }
  return out;
}

/** Compact text rendering of blocks for prompts. */
export function blocksForPrompt(blocks: Block[], limit = 160): string {
  return blocks
    .slice(0, limit)
    .map((b) => `[${b.id}] ${b.kind}${b.level ? ` h${b.level}` : ""}${b.href ? ` -> ${b.href}` : ""}: ${b.text}`)
    .join("\n");
}
