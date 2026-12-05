"use client";

import { useRef, useState } from "react";
import { AlertTriangle, MessageSquareQuote, Paperclip, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Textarea } from "@/components/ui/textarea";

// The first thing in the questions step: tells the user which voice-of-customer
// analysis the agent will read before writing anything, and lets them keep it,
// swap in their own for this run, or skip it.

export type VocStatusProp =
  | { connected: false }
  | { connected: true; ok: true; label: string; chars: number; rows: number | null }
  | { connected: true; ok: false; error: string }
  | null;

export type VocChoice = {
  choice: "connected" | "upload" | "none";
  text?: string;
  xlsx_base64?: string;
  file_name?: string;
};

const ACCEPT = ".json,.xlsx,.csv,.tsv,.txt,.md,application/json,text/plain,text/csv,text/markdown";
const MAX_FILE = 8 * 1024 * 1024;

export function defaultVocChoice(status: VocStatusProp): VocChoice {
  return { choice: status?.connected && status.ok ? "connected" : "none" };
}

export function vocChoiceReady(v: VocChoice): boolean {
  return v.choice !== "upload" || !!v.xlsx_base64 || (v.text ?? "").trim().length >= 20;
}

function chars(n: number): string {
  return `${n.toLocaleString("en-US")} characters`;
}

function toBase64(buf: ArrayBuffer): string {
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function VocChoiceField({ status, value, onChange }: { status: VocStatusProp; value: VocChoice; onChange: (v: VocChoice) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const connected = !!status?.connected && status.ok;

  async function attach(f: File | undefined) {
    setFileErr(null);
    if (!f) return;
    if (f.size > MAX_FILE) return setFileErr("That file is over 8 MB. Export the relevant tabs, or paste the text.");
    if (/\.xlsx$/i.test(f.name)) {
      onChange({ choice: "upload", xlsx_base64: toBase64(await f.arrayBuffer()), file_name: f.name });
    } else {
      onChange({ choice: "upload", text: await f.text(), file_name: f.name });
    }
  }

  const option = (choice: VocChoice["choice"], title: string, sub: string, disabled = false) => (
    <label
      className={cn(
        "cursor-pointer rounded-lg border p-3 text-sm transition-colors",
        value.choice === choice ? "border-foreground/40 bg-muted" : "border-border hover:bg-muted",
        disabled && "pointer-events-none opacity-50"
      )}
    >
      <input
        type="radio"
        name="voc"
        className="sr-only"
        checked={value.choice === choice}
        disabled={disabled}
        onChange={() => onChange(choice === "upload" ? { choice, text: value.text, xlsx_base64: value.xlsx_base64, file_name: value.file_name } : { choice })}
      />
      <div className="font-medium">{title}</div>
      <div className="mt-1 text-xs text-muted-foreground">{sub}</div>
    </label>
  );

  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-medium">Voice of customer</legend>
      <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
        <MessageSquareQuote className="mt-0.5 h-4 w-4 shrink-0" />
        {status?.connected && status.ok ? (
          <p>
            I&apos;m connected to your voice-of-customer analysis: <b>{status.label}</b>
            {status.rows !== null ? ` · ${status.rows.toLocaleString()} rows` : ""} · {chars(status.chars)}. I read all of it
            before I write anything: it goes into my prompt verbatim, and I ground the teardown and every line of the variant in it. You can go with it, or
            skip it and give me a newer analysis to write from instead.
          </p>
        ) : status?.connected ? (
          <p>
            I&apos;m connected to a voice-of-customer analysis, but I can&apos;t read it right now:{" "}
            <span className="text-amber-600">{status.error}</span> Give me an analysis to use for this run, or continue without one.
          </p>
        ) : (
          <p>
            No voice-of-customer analysis is connected yet, so I&apos;d write from the page and the ICP alone. Paste or attach an analysis to use for this
            run, or continue without one.
          </p>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {option("connected", "Use the connected analysis", connected ? "Read in full before anything is written." : "Not available", !connected)}
        {option("upload", connected ? "Skip it: use my analysis" : "Use my analysis", "Paste it or attach a file. Used for this run only.")}
        {option("none", "No voice of customer", "Write from the page and the ICP alone.")}
      </div>
      {value.choice === "upload" && (
        <div className="space-y-2">
          {value.file_name ? (
            <div className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
              <Paperclip className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{value.file_name}</span>
              <button type="button" className="rounded p-1 hover:bg-muted" aria-label="Remove file" onClick={() => onChange({ choice: "upload" })}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <Textarea
              rows={6}
              value={value.text ?? ""}
              onChange={(e) => onChange({ choice: "upload", text: e.target.value })}
              placeholder="Paste your voice-of-customer analysis: themes, quotes, interview notes, reviews…"
              aria-label="Your voice-of-customer analysis"
              className="text-sm"
            />
          )}
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <button type="button" className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground" onClick={() => file.current?.click()}>
              <Paperclip className="h-3 w-3" /> Attach a file
            </button>
            <span>.json, .xlsx, .csv, .txt or .md, up to 8 MB</span>
            <input ref={file} type="file" accept={ACCEPT} className="hidden" onChange={(e) => attach(e.target.files?.[0])} />
          </div>
          {fileErr && (
            <p className="flex items-center gap-1 text-xs text-destructive">
              <AlertTriangle className="h-3 w-3" /> {fileErr}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}

type Insight = { insight: string; quotes?: string[]; strength?: string };
type Digest = {
  overview?: string;
  motivations?: Insight[];
  pains?: Insight[];
  values?: Insight[];
  objections?: Insight[];
  triggers?: Insight[];
  customer_language?: string[];
  avoid?: string[];
  relevant_to_audience?: string;
  caveats?: string;
};
type Rec = { choice: "connected" | "upload" | "none"; label?: string; chars?: number; truncated?: boolean; read_at?: string; digest?: Digest };

/** What the run took from the voice-of-customer analysis, shown with the results. */
export function VocSummary({ voc }: { voc: Rec | null | undefined }) {
  if (!voc) return null;
  if (voc.choice === "none") {
    return <p className="text-xs text-muted-foreground">Voice of customer: skipped for this run, so buyer needs are the model&apos;s hypothesis.</p>;
  }
  const d = voc.digest;
  if (!voc.read_at) return <p className="text-xs text-muted-foreground">Voice of customer: {voc.label}, not read yet.</p>;
  if (!d) {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm">
        <MessageSquareQuote className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          Written from your voice of customer: <b>{voc.label}</b>
          <span className="text-muted-foreground">
            {voc.chars ? ` · all ${chars(voc.chars)} in the system prompt, verbatim` : ""} · {new Date(voc.read_at).toLocaleString()}
          </span>
        </span>
      </p>
    );
  }
  const group = (title: string, items?: Insight[]) =>
    items?.length ? (
      <div>
        <div className="font-medium">{title}</div>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {items.map((i, k) => (
            <li key={k}>
              {i.insight} {i.strength && <span className="text-xs text-muted-foreground">({i.strength})</span>}
              {!!i.quotes?.length && <div className="text-xs text-muted-foreground">{i.quotes.map((q) => `“${q}”`).join(" · ")}</div>}
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <details className="rounded-lg border border-border text-sm">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2">
        <MessageSquareQuote className="h-4 w-4 shrink-0" />
        <span>
          Written from your voice of customer: <b>{voc.label}</b>
          <span className="text-muted-foreground">
            {voc.chars ? ` · ${chars(voc.chars)} read in full and summarised` : ""}
            {voc.read_at ? ` · ${new Date(voc.read_at).toLocaleString()}` : ""}
            {voc.truncated ? " · very long, only the first part was read" : ""}
          </span>
        </span>
      </summary>
      <div className="space-y-3 border-t border-border p-3">
        {d.overview && <p>{d.overview}</p>}
        {d.relevant_to_audience && (
          <p>
            <span className="font-medium">Most relevant to this audience:</span> {d.relevant_to_audience}
          </p>
        )}
        {group("Motivations", d.motivations)}
        {group("Pains", d.pains)}
        {group("What they value", d.values)}
        {group("Objections and anxieties", d.objections)}
        {group("Purchase triggers", d.triggers)}
        {!!d.customer_language?.length && (
          <div>
            <div className="font-medium">Their words</div>
            <p className="mt-1 text-muted-foreground">{d.customer_language.map((p) => `“${p}”`).join(" · ")}</p>
          </div>
        )}
        {!!d.avoid?.length && (
          <div>
            <div className="font-medium">Avoid</div>
            <p className="mt-1 text-muted-foreground">{d.avoid.join(" · ")}</p>
          </div>
        )}
        {d.caveats && <p className="text-xs text-muted-foreground">Caveats: {d.caveats}</p>}
      </div>
    </details>
  );
}
