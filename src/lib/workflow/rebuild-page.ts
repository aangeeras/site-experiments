import { pageFromBlocks, textToBlocks } from "./blocks";
import type { Rebuild } from "./teardown/schemas";

// A rebuilt version (B or C) as a simple page: used to preview version C (which
// is a proposal, not built on the live page) and to score its copy with the
// same checklist as B. Section copy uses labelled lines (Headline:, Body:, CTA:…).

type RebuildOk = Extract<Rebuild, { status: "ok" }>;

export function rebuildToText(r: RebuildOk): string {
  const lines: string[] = [];
  const isHero = (name: string) => /hero/i.test(name);
  for (const s of r.sections) {
    lines.push(`${isHero(s.name) ? "#" : "##"} ${s.name.replace(/\s*\(.*?\)\s*$/, "")}`);
    for (const raw of s.copy.split(/\n+/)) {
      const line = raw.trim();
      if (!line) continue;
      const m = line.match(/^(headline|subhead|subheadline|body|bullets?|cta|proof|label|caption)\s*:\s*(.*)$/i);
      const key = m?.[1].toLowerCase() ?? "";
      const text = (m ? m[2] : line).trim();
      if (!text) continue;
      if (key === "headline") lines.push(`${isHero(s.name) ? "#" : "###"} ${text}`);
      else if (key === "cta") for (const label of text.split(/\s*(?:\||;| \/ )\s*/)) lines.push(`CTA: ${label.replace(/^["“]|["”]$/g, "")}`);
      else if (key.startsWith("bullet")) for (const b of text.split(/\s*[;•]\s*/)) lines.push(`- ${b}`);
      else lines.push(/^[-*•]\s+/.test(text) ? text : text);
    }
  }
  return lines.join("\n");
}

/** Version C (or B) as a clean preview page, clearly labelled as a proposal. */
export function rebuildToHtml(r: RebuildOk, title: string, banner: string): string {
  return pageFromBlocks(textToBlocks(rebuildToText(r)), { title, banner });
}
