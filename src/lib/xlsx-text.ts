import { unzipSync, strFromU8 } from "fflate";

// Reads every tab of an .xlsx workbook (a Google Sheets export, or a file the
// user attached) into plain text: one "## Tab" section per sheet, one line per
// row with cells separated by " | ". Only cell text is kept (no formatting or
// formulas). Pure JS, so it runs in the Worker, in Node and in tests.

export type SheetText = { name: string; rows: number; text: string };

function decode(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

/** Text of every <t> run inside an XML fragment (rich text has several). */
function runs(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return decode(out);
}

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function xlsxToSheets(bytes: Uint8Array): SheetText[] {
  const files = unzipSync(bytes, { filter: (f) => f.name.startsWith("xl/") });
  const read = (p: string) => (files[p] ? strFromU8(files[p]) : "");

  const shared: string[] = [];
  for (const m of read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(runs(m[1]));

  // Sheet order and names from the workbook; file paths from its relationships.
  const rels = new Map<string, string>();
  for (const m of read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/\bId="([^"]+)"/)?.[1];
    const target = m[0].match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) rels.set(id, target.replace(/^\/?(xl\/)?/, "xl/"));
  }
  const sheets: SheetText[] = [];
  for (const m of read("xl/workbook.xml").matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = decode(m[0].match(/\bname="([^"]*)"/)?.[1] ?? "Sheet");
    const rid = m[0].match(/\br:id="([^"]+)"/)?.[1];
    const xml = read((rid && rels.get(rid)) || "");
    const lines: string[] = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const body = c[2] ?? "";
        const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1];
        const type = attrs.match(/\bt="([^"]+)"/)?.[1];
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let text = "";
        if (type === "s" && v !== undefined) text = shared[Number(v)] ?? "";
        else if (type === "inlineStr") text = runs(body);
        else if (v !== undefined) text = decode(v);
        const i = ref ? colIndex(ref) : cells.length;
        while (cells.length < i) cells.push("");
        cells[i] = text.replace(/\s+/g, " ").trim();
      }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) lines.push(cells.join(" | "));
    }
    sheets.push({ name, rows: lines.length, text: lines.join("\n") });
  }
  return sheets;
}

export function sheetsToText(sheets: SheetText[]): string {
  return sheets
    .filter((s) => s.rows > 0)
    .map((s) => `## ${s.name}\n${s.text}`)
    .join("\n\n");
}
