import "server-only";
import voc from "../../../prompts/voc/voc_india.json";
import { SYSTEM_TAIL } from "./system-prompt";

// The built-in research: the voice-of-customer study bundled with the tool
// (prompts/voc/voc_india.json, by Aangeeras, who built the tool) and the
// feature-positioning study inside the system prompt. Summarised for the
// questions step, and shown in full on /research.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Table = { title?: string | null; columns?: string[]; rows: Array<Record<string, unknown>> };

const VERTICALS: Record<string, string> = {
  LEN: "Lending",
  INS: "Insurance",
  WLT: "Wealth & broking",
  EDU: "Education",
  HLT: "Healthcare",
  RE: "Real estate",
  B2B: "B2B marketplaces",
};

export type ResearchSummary = {
  title: string;
  date: string;
  quotes: number;
  deployed: number;
  industries: string[];
  needs: Array<{ code: string; need: string }>;
  vendors: number;
  topVendors: string[];
};

function quotes(): Array<Record<string, unknown>> {
  return (voc as Any).tabs["Message mining"].tables.flatMap((t: Table) => t.rows);
}

export function industryOfQuote(q: Record<string, unknown>): string {
  const id = String(q.ID ?? "");
  return VERTICALS[id.split("-")[1] ?? ""] ?? String(q.Vertical ?? "Other");
}

function vendorCounts(): Array<[string, number]> {
  const c = new Map<string, number>();
  for (const q of quotes()) {
    for (const v of String(q["Vendor(s) mentioned"] ?? "").split(/[;,]/)) {
      const x = v.trim();
      if (x && !/^(none|n\/a|-|not stated|unknown)$/i.test(x)) c.set(x, (c.get(x) ?? 0) + 1);
    }
  }
  return [...c.entries()].sort((a, b) => b[1] - a[1]);
}

export function researchSummary(): ResearchSummary {
  const q = quotes();
  const vendors = vendorCounts();
  return {
    title: (voc as Any).title,
    date: (voc as Any).generated,
    quotes: q.length,
    deployed: q.filter((r) => r["Buyer stage"] === "deployed").length,
    industries: [...new Set(q.map(industryOfQuote))],
    needs: ((voc as Any).cross_vertical_needs ?? []).map((n: Any) => ({ code: n.code, need: n.need })),
    vendors: vendors.length,
    topVendors: vendors.filter(([v]) => !/sarvam|in-house|unnamed|multiple/i.test(v)).slice(0, 4).map(([v]) => v),
  };
}

/** Every tab of the voice-of-customer study, as tables. */
export function researchTabs(): Array<{ name: string; tables: Table[] }> {
  return Object.entries((voc as Any).tabs as Record<string, { tables: Table[] }>).map(([name, t]) => ({ name, tables: t.tables }));
}

/** The feature-positioning study from the system prompt: competitor pages, claims and headline candidates. */
export function positioningStudy(): Record<string, unknown> | null {
  const start = SYSTEM_TAIL.indexOf('{"about":');
  const end = SYSTEM_TAIL.indexOf("</uvp_positioning>", start);
  if (start < 0 || end < 0) return null;
  try {
    return JSON.parse(SYSTEM_TAIL.slice(start, end).trim());
  } catch {
    return null;
  }
}
