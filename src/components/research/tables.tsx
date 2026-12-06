"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

// Readable tables for the built-in research (/research): any list of rows,
// with links made clickable, and the buyer quotes filterable by industry.

type Row = Record<string, unknown>;

function Cell({ v }: { v: unknown }) {
  if (v == null || v === "") return <span className="text-muted-foreground">–</span>;
  if (Array.isArray(v)) return <>{v.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join("; ")}</>;
  if (typeof v === "object") return <>{JSON.stringify(v)}</>;
  const s = String(v);
  if (/^https?:\/\/\S+$/.test(s))
    return (
      <a href={s} target="_blank" rel="noreferrer" className="break-all text-primary underline underline-offset-2">
        source
      </a>
    );
  return <>{s}</>;
}

export function DataTable({ rows, columns, title }: { rows: Row[]; columns?: string[]; title?: string | null }) {
  const cols = columns?.length ? columns : [...new Set(rows.flatMap((r) => Object.keys(r)))];
  if (!rows.length) return null;
  return (
    <div className="space-y-1">
      {title && <h3 className="text-sm font-semibold">{title}</h3>}
      <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              {cols.map((c) => (
                <th key={c} className="px-2 py-1.5 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r, i) => (
              <tr key={i} className="align-top">
                {cols.map((c) => (
                  <td key={c} className="max-w-md px-2 py-1.5">
                    <Cell v={r[c]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const QUOTE_COLS = ["What exactly did the customer/prospect say?", "Speaker name or handle", "Designation", "Company", "Buyer stage", "Underlying need", "Where can this feedback be found?"];

export function QuotesTable({ rows, industries }: { rows: Array<Row & { industry: string }>; industries: string[] }) {
  const [pick, setPick] = useState("All");
  const shown = useMemo(() => (pick === "All" ? rows : rows.filter((r) => r.industry === pick)), [rows, pick]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {["All", ...industries].map((x) => (
          <button
            key={x}
            type="button"
            onClick={() => setPick(x)}
            className={cn("rounded-full border px-3 py-1 text-xs", pick === x ? "border-foreground bg-foreground text-background" : "border-border hover:bg-muted")}
          >
            {x} ({x === "All" ? rows.length : rows.filter((r) => r.industry === x).length})
          </button>
        ))}
      </div>
      <DataTable rows={shown.map((r) => ({ Industry: r.industry, ...Object.fromEntries(QUOTE_COLS.map((c) => [c, r[c]])) }))} columns={["Industry", ...QUOTE_COLS]} />
    </div>
  );
}
