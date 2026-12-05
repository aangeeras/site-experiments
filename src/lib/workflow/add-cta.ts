import * as cheerio from "cheerio";
import { sha256Hex } from "@/lib/hash";
import { extractBlocks, type Block } from "./blocks";

/**
 * A page with no button can't be A/B tested on clicks. When the person names
 * the action, add that button at the end of the BASELINE (so both arms get
 * it and only the variant's other edits differ). Returns the new baseline.
 */
export async function addCtaToBaseline(html: string, label: string): Promise<{ html: string; blocks: Block[]; sha256: string; ctaId: string }> {
  const $ = cheerio.load(html);
  const used = new Set($("[data-xp-id]").map((_, el) => $(el).attr("data-xp-id")).get());
  let n = used.size + 1;
  while (used.has(`b${n}`)) n++;
  const id = `b${n}`;
  const a = $('<a class="btn" href="#convert"></a>');
  a.attr("data-xp-id", id);
  a.attr("data-xp-added", "1");
  a.text(label);
  if (!$("style[data-xp-cta]").length) {
    $("head").append(
      `<style data-xp-cta>a[data-xp-added]{display:inline-block;background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;margin:24px 0}</style>`
    );
  }
  $("body").append($("<p></p>").append(a));
  const { html: tagged, blocks } = extractBlocks($.html());
  return { html: tagged, blocks, sha256: await sha256Hex(tagged), ctaId: id };
}
