import type { Block } from "./blocks";

// The current page's main sections, in order: each starts at a main heading
// (h1/h2) and runs to the next. The rebuild plans every one of them
// (<page_plan>), and the writer is checked against that plan.

export type PageSection = { index: number; key: string; heading_id: string | null; heading: string; block_ids: string[] };

/** The site's own header (menu, announcement bar): menu links, and anything before the page's main heading. Not this page's copy. */
export function siteChrome(blocks: Block[]): Set<string> {
  const h1 = blocks.find((b) => b.kind === "heading" && b.level === 1);
  return new Set(blocks.filter((b) => !!b.nav || (!!h1 && b.order < h1.order)).map((b) => b.id));
}

export function pageSections(all: Block[]): PageSection[] {
  // The page starts at its main heading: the site's header is never a section to plan or rewrite.
  const chrome = siteChrome(all);
  const blocks = all.filter((b) => !chrome.has(b.id));
  const isMain = (b: Block, max: number) => b.kind === "heading" && (b.level ?? 2) <= max;
  const max = blocks.some((b) => isMain(b, 2)) ? 2 : 3;
  const out: PageSection[] = [];
  let cur: PageSection | null = null;
  for (const b of blocks) {
    if (isMain(b, max)) {
      cur = { index: out.length + 1, key: `S${out.length + 1}`, heading_id: b.id, heading: b.text, block_ids: [b.id] };
      out.push(cur);
    } else if (cur) {
      cur.block_ids.push(b.id);
    } else {
      cur = { index: out.length + 1, key: `S${out.length + 1}`, heading_id: null, heading: "Top of the page (before the first main heading)", block_ids: [b.id] };
      out.push(cur);
    }
  }
  return out;
}

export function sectionsForPrompt(sections: PageSection[], blocks: Block[]): string {
  const text = new Map(blocks.map((b) => [b.id, b]));
  return sections
    .map((s) => {
      const first = s.block_ids
        .filter((id) => id !== s.heading_id)
        .slice(0, 2)
        .map((id) => text.get(id)?.text.slice(0, 80))
        .filter(Boolean)
        .join(" / ");
      return `${s.key} ${s.heading_id ? `[${s.heading_id}] ` : ""}"${s.heading.slice(0, 80)}" (${s.block_ids.length} blocks)${first ? `: ${first}` : ""}`;
    })
    .join("\n");
}

/** Which section a block belongs to. */
export function sectionOfBlock(sections: PageSection[], blockId: string): PageSection | undefined {
  return sections.find((s) => s.block_ids.includes(blockId));
}
