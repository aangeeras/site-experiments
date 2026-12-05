// Pure helpers (no server-only imports), shared by the app and scripts/gen-voc.ts.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const scalar = (v: Json) => v === null || typeof v !== "object";
const cell = (v: Json): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).replace(/\s*\n\s*/g, " ").replace(/\|/g, "/");

/**
 * A JSON analysis as compact prompt text, losing nothing: every key is kept as
 * a heading or "key: value", and an array of flat objects (a table) becomes a
 * header row plus one " | " line per row, so column names aren't repeated on
 * every row. {title, columns, rows} tables keep their column order.
 */
export function jsonToPromptText(v: Json, depth = 1): string {
  if (scalar(v)) return cell(v);
  if (Array.isArray(v)) {
    if (v.every(scalar)) return v.map((x) => `- ${cell(x)}`).join("\n");
    if (v.every((r) => r && typeof r === "object" && !Array.isArray(r) && Object.values(r).every(scalar))) {
      const cols: string[] = [];
      for (const r of v as Array<Record<string, Json>>) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
      return [cols.join(" | "), ...(v as Array<Record<string, Json>>).map((r) => cols.map((c) => cell(r[c] ?? null)).join(" | "))].join("\n");
    }
    // Tables carry their own title; other items are numbered.
    const isTable = (x: Json) => !!x && typeof x === "object" && !Array.isArray(x) && Array.isArray(x.rows) && Array.isArray(x.columns);
    return v.map((x, i) => (isTable(x) ? jsonToPromptText(x, depth) : `${"#".repeat(Math.min(depth, 6))} [${i + 1}]\n${jsonToPromptText(x, depth + 1)}`)).join("\n\n");
  }
  const o = v as Record<string, Json>;
  if (Array.isArray(o.rows) && Array.isArray(o.columns)) {
    const cols = (o.columns as Json[]).map(String);
    const rows = (o.rows as Json[]).map((r) =>
      Array.isArray(r) ? r.map(cell).join(" | ") : cols.map((c) => cell((r as Record<string, Json>)?.[c] ?? null)).join(" | ")
    );
    const title = o.title && o.title !== "None" ? `${"#".repeat(Math.min(depth, 6))} ${cell(o.title)}\n` : "";
    const rest = Object.entries(o).filter(([k]) => !["title", "columns", "rows"].includes(k));
    return `${title}${[cols.join(" | "), ...rows].join("\n")}${rest.length ? `\n${jsonToPromptText(Object.fromEntries(rest), depth + 1)}` : ""}`;
  }
  return Object.entries(o)
    .filter(([, x]) => !(Array.isArray(x) && x.length === 0))
    .map(([k, x]) => (scalar(x) ? `${k}: ${cell(x)}` : `${"#".repeat(Math.min(depth, 6))} ${k}\n${jsonToPromptText(x, depth + 1)}`))
    .join("\n\n");
}

/** A JSON analysis becomes compact prompt text (parameter names intact); anything else stays text. */
export function normalizeVocText(raw: string): { text: string; json: boolean; keys: string[] } {
  const t = raw.trim();
  if (/^[[{]/.test(t)) {
    try {
      const parsed = JSON.parse(t) as Json;
      const keys = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? Object.keys(parsed) : [];
      return { text: jsonToPromptText(parsed), json: true, keys };
    } catch {
      /* not JSON after all */
    }
  }
  return { text: t, json: false, keys: [] };
}

export function jsonLabel(name: string, keys: string[]): string {
  return keys.length ? `${name} (JSON: ${keys.slice(0, 8).join(", ")}${keys.length > 8 ? ", …" : ""})` : `${name} (JSON)`;
}

export const VOC_PROMPT_LIMIT = 60_000;
// The vertical is in the ID (IN-RE-04 = real estate); the analysis tabs carry
// each quote's aspect, message type and theme, so the quote table keeps only
// what they cite it for: who said it and the words.
const QUOTE_COLS = ["ID", "Company", "What exactly did the customer/prospect say?"];
const SHORT: Record<string, string> = { "What exactly did the customer/prospect say?": "Quote" };
const DROP_TOP = new Set(["source_claude_sheet", "google_sheet"]);

type Table = { title?: Json; columns: string[]; rows: Array<Record<string, Json>> };

function trim(s: string, n: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), n - 20)).replace(/[,;:.\s]+$/, "")} …`;
}

function build(src: Record<string, Json>, quoteLen: number): string {
  const doc = JSON.parse(JSON.stringify(src)) as Record<string, Json>;
  for (const k of Object.keys(doc)) if (DROP_TOP.has(k)) delete doc[k];
  const tabs = doc.tabs as Record<string, { notes: Json[]; tables: Table[] }>;
  const mm = tabs["Message mining"]?.tables?.[0];
  if (mm) {
    const cols = QUOTE_COLS.filter((c) => mm.columns.includes(c));
    const prefixes = new Map<string, string>();
    for (const r of mm.rows) {
      const p = String(r.ID ?? "").match(/^IN-[A-Z0-9]+/)?.[0];
      if (p && !prefixes.has(p)) prefixes.set(p, String(r.Vertical ?? ""));
    }
    mm.title = `Verbatim quotes, cited by row ID in the tabs above (ID prefix = vertical: ${[...prefixes].map(([p, v]) => `${p} ${v}`).join(", ")}; "…" = quote shortened)`;
    mm.columns = cols.map((c) => SHORT[c] ?? c);
    mm.rows = mm.rows.map((r) =>
      Object.fromEntries(cols.map((c) => [SHORT[c] ?? c, c === "What exactly did the customer/prospect say?" ? trim(String(r[c] ?? ""), quoteLen) : r[c] ?? null]))
    );
  }
  return jsonToPromptText(doc as Json);
}

/**
 * The VoC section of the system prompt, under VOC_PROMPT_LIMIT characters.
 * Every analysis tab is kept whole. The "Message mining" table (the verbatim
 * quotes the tabs cite by row ID) keeps every row with ID, company and quote;
 * source metadata (URLs, dates, size bands…) is left out, and quote text is
 * shortened only as far as needed to fit.
 */
export function buildVocPrompt(src: Record<string, Json>, fileName: string): { text: string; quoteLen: number; label: string } {
  let quoteLen = 400;
  let text = build(src, quoteLen);
  while (text.length >= VOC_PROMPT_LIMIT && quoteLen > 60) text = build(src, (quoteLen -= 10));
  if (text.length >= VOC_PROMPT_LIMIT) throw new Error(`voice of customer is ${text.length} characters even with quotes at ${quoteLen}; the limit is ${VOC_PROMPT_LIMIT}`);
  const label = `${String(src.title ?? fileName)}${src.generated ? ` (${String(src.generated)})` : ""}`;
  return { text, quoteLen, label };
}
