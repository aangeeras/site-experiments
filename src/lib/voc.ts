import "server-only";
import { z } from "zod";
import { jsonCall } from "@/lib/llm";
import { jsonLabel, normalizeVocText } from "@/lib/voc-text";
import { VOC_LABEL, VOC_PROMPT, VOC_PROMPT_LIMIT } from "@/lib/workflow/teardown/voc-prompt";

export { normalizeVocText };

// Voice of customer (VoC): the team's living research on what buyers want, fear
// and say. The team's analysis (prompts/voc/*.json, built into the prompt by
// npm run gen:voc, under 60,000 characters) is put verbatim into the system
// prompt of every writing call, so it is read in full before anything is
// written. Per experiment the user may keep it, swap in their own analysis for
// that run, or run without it. A swapped-in analysis that is too long to sit in
// the prompt verbatim is read in full and condensed into a digest instead.
// VoC describes the buyers, never the product.

/** Analyses up to this size go into the system prompt verbatim. */
export const VOC_INLINE_MAX = VOC_PROMPT_LIMIT;
export const VOC_MAX_CHARS = 900_000; // read in full up to this; beyond, the rest is cut and reported
const CHUNK_CHARS = 180_000; // ~45k tokens per digest call

export type VocText = { label: string; text: string; json?: boolean };

/** Whether runs have a connected analysis (the one built into the prompt). */
export function vocConnected(): boolean {
  return VOC_PROMPT.trim().length > 0;
}

/** The connected analysis: the team's VoC, already in prompt form. */
export function loadConnectedVoc(): VocText | null {
  return vocConnected() ? { label: VOC_LABEL, text: VOC_PROMPT, json: true } : null;
}

export type VocStatus = { connected: false } | { connected: true; ok: true; label: string; chars: number; rows: number | null };

/** For the questions step: which analysis is connected. */
export function vocStatus(): VocStatus {
  const v = loadConnectedVoc();
  return v ? { connected: true, ok: true, label: v.label, chars: v.text.length, rows: null } : { connected: false };
}

// ---- The per-experiment record (stored in experiments.teardown_request.voc) ----

const Insight = z.object({
  insight: z.string(),
  quotes: z.array(z.string()).default([]),
  strength: z.enum(["strong", "moderate", "weak"]).catch("moderate"),
});
const list = <T extends z.ZodTypeAny>(t: T) => z.array(t).nullish().transform((v) => v ?? []);
const str = z.string().nullish().transform((v) => v ?? "");

export const VocDigestSchema = z.object({
  overview: str,
  segments: list(z.object({ name: z.string(), what_matters: str })),
  motivations: list(Insight),
  pains: list(Insight),
  values: list(Insight),
  objections: list(Insight),
  triggers: list(Insight),
  customer_language: list(z.string()),
  avoid: list(z.string()),
  relevant_to_audience: str,
  caveats: str,
});
export type VocDigest = z.infer<typeof VocDigestSchema>;

export const VocRecordSchema = z.object({
  choice: z.enum(["connected", "upload", "none"]),
  label: z.string().default(""),
  /** Uploaded text waiting to be read (dropped once digested). */
  text: z.string().optional(),
  chars: z.number().optional(),
  sha256: z.string().optional(),
  truncated: z.boolean().optional(),
  read_at: z.string().optional(),
  /** The analysis verbatim, when small enough to sit in the system prompt in full. */
  full: z.string().optional(),
  json: z.boolean().optional(),
  digest: VocDigestSchema.optional(),
});
export type VocRecord = z.infer<typeof VocRecordSchema>;

export function readVoc(teardownRequest: unknown): VocRecord | null {
  const v = (teardownRequest as { voc?: unknown } | null)?.voc;
  const r = VocRecordSchema.safeParse(v);
  return r.success ? r.data : null;
}

/** What the user chose for this run, ready to store (connected sources are read when the run starts). */
export function vocChoiceRecord(input: { choice: "connected" | "upload" | "none"; text?: string; label?: string }): VocRecord {
  if (input.choice === "upload") {
    const n = normalizeVocText(input.text ?? "");
    // Stored until the run reads it, so keep it well under D1's 2 MB per value.
    let text = n.text.slice(0, VOC_MAX_CHARS);
    const enc = new TextEncoder();
    while (enc.encode(text).length > 1_400_000) text = text.slice(0, Math.floor(text.length * 0.9));
    const label = input.label || "Analysis supplied for this run";
    return { choice: "upload", label: n.json ? jsonLabel(label, n.keys) : label, text, json: n.json, chars: text.length, truncated: text.length < n.text.length };
  }
  if (input.choice === "connected") return { choice: "connected", label: "Connected voice-of-customer analysis" };
  return { choice: "none", label: "Skipped" };
}

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const DIGEST_SYSTEM = `You are a customer-research analyst. You read a voice-of-customer (VoC) analysis in full: interviews, reviews, survey answers, sales-call notes, support tickets, or an analyst's synthesis of them. You extract every insight a copywriter needs, without inventing anything.
Rules:
- Read ALL of it before answering. Cover every theme that appears, not just the first ones.
- Quotes must be verbatim from the text (short, under 25 words). Never invent or paraphrase inside quote marks.
- "strength": strong = recurring or emphasised across many sources; moderate = several mentions; weak = one-off.
- These are statements about the BUYERS (what they want, fear and say), not facts about the product. Do not turn a customer's wish into a product capability.
- If the material is thin, contradictory or off-topic, say so in "caveats".`;

const DIGEST_SHAPE = `JSON shape:
{"overview":"3-5 sentences: who the customers are and the big picture",
 "segments":[{"name":"...","what_matters":"..."}],
 "motivations":[{"insight":"...","quotes":["verbatim"],"strength":"strong|moderate|weak"}],
 "pains":[...same...], "values":[...what they value, dealbreakers...], "objections":[...uncertainties, risks, reasons not to buy...], "triggers":[...what prompts them to act now...],
 "customer_language":["exact words and phrases customers use"],
 "avoid":["words, claims or angles that put them off"],
 "relevant_to_audience":"which insights matter most for the audience named below, and why",
 "caveats":"gaps or doubts about this research, or empty"}`;

function chunks(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > CHUNK_CHARS) {
    // Cut at a line break so a row or quote isn't split.
    let cut = rest.lastIndexOf("\n", CHUNK_CHARS);
    if (cut < CHUNK_CHARS / 2) cut = CHUNK_CHARS;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.trim()) out.push(rest);
  return out;
}

/** Reads the whole analysis (in parts if large, then merged) into one digest. */
export async function digestVoc(text: string, audience: string): Promise<VocDigest> {
  const parts = chunks(text.slice(0, VOC_MAX_CHARS));
  const read = await Promise.all(
    parts.map(async (part, i) => {
      const { data } = await jsonCall({
        schema: VocDigestSchema,
        system: DIGEST_SYSTEM,
        user: `Audience for this run: ${audience}\n\n${parts.length > 1 ? `This is part ${i + 1} of ${parts.length} of the analysis.\n\n` : ""}<voc>\n${part}\n</voc>\n\n${DIGEST_SHAPE}`,
        temperature: 0.1,
        maxTokens: 7000,
      });
      return data;
    })
  );
  if (read.length === 1) return read[0];
  const { data } = await jsonCall({
    schema: VocDigestSchema,
    system: DIGEST_SYSTEM,
    user: `Audience for this run: ${audience}\n\nThe analysis was read in ${read.length} parts. Merge these part digests into ONE digest: combine duplicate insights (raise strength when a theme recurs across parts), keep the best verbatim quotes, keep every distinct theme.\n\n${JSON.stringify(read)}\n\n${DIGEST_SHAPE}`,
    temperature: 0.1,
    maxTokens: 8000,
  });
  return data;
}

/**
 * Reads the chosen analysis for a run. One that fits the prompt (always true of
 * the built-in analysis) goes in verbatim; a longer one is read in full and
 * condensed into a digest. Returns the updated record, or null/none if skipped.
 */
export async function prepareVoc(rec: VocRecord | null, audience: string): Promise<VocRecord | null> {
  if (!rec || rec.choice === "none") return rec;
  if (rec.read_at) return rec;
  let text = rec.text ?? "";
  let label = rec.label;
  let json = !!rec.json;
  if (rec.choice === "connected") {
    const v = loadConnectedVoc();
    if (!v) throw new Error("No voice-of-customer analysis is built into the prompt (prompts/voc/*.json).");
    text = v.text;
    label = v.label;
    json = !!v.json;
  }
  if (!text.trim()) throw new Error("The voice-of-customer analysis is empty.");
  const fits = text.length <= VOC_INLINE_MAX;
  return {
    choice: rec.choice,
    label,
    chars: text.length,
    truncated: text.length > VOC_MAX_CHARS || rec.truncated,
    sha256: await sha256(text),
    read_at: new Date().toISOString(),
    // The built-in analysis is in the code already; store it only for uploads.
    full: fits && rec.choice === "upload" ? text : undefined,
    json,
    digest: fits ? undefined : await digestVoc(text, audience),
  };
}

function insights(title: string, items: VocDigest["motivations"]): string {
  if (!items.length) return "";
  return `${title}:\n${items
    .map((i) => `- ${i.insight} (${i.strength})${i.quotes.length ? ` — ${i.quotes.map((q) => `"${q}"`).join("; ")}` : ""}`)
    .join("\n")}`;
}

/** The verbatim analysis for a prepared record, if it fits the prompt. */
function fullText(rec: VocRecord): string | null {
  if (rec.full) return rec.full;
  if (rec.choice === "connected" && !rec.digest && vocConnected()) return VOC_PROMPT;
  return null;
}

function digestText(d: VocDigest): string {
  return [
    d.overview && `Overview: ${d.overview}`,
    d.segments.length ? `Segments:\n${d.segments.map((s) => `- ${s.name}: ${s.what_matters}`).join("\n")}` : "",
    insights("Motivations", d.motivations),
    insights("Pains", d.pains),
    insights("What they value / dealbreakers", d.values),
    insights("Objections and anxieties", d.objections),
    insights("Purchase triggers", d.triggers),
    d.customer_language.length ? `Customer language (their own words):\n${d.customer_language.map((p) => `- "${p}"`).join("\n")}` : "",
    d.avoid.length ? `Avoid:\n${d.avoid.map((p) => `- ${p}`).join("\n")}` : "",
    d.relevant_to_audience && `Most relevant to this audience: ${d.relevant_to_audience}`,
    d.caveats && `Caveats: ${d.caveats}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

const attr = (s: string) => s.replace(/"/g, "'");

/**
 * The run's <voice_of_customer> section of the system prompt (position 2).
 * The built-in analysis gives the same text on every run, so the prompt stays
 * identical and cacheable; only runs that swap or skip it differ. Its rules
 * (buyers are not the product, cite row IDs) live in <grounding>.
 */
export function vocSection(rec: VocRecord | null | undefined): string {
  const builtIn = !rec || rec.choice === "connected";
  if (rec?.choice === "none" || (builtIn && !vocConnected())) {
    return `<voice_of_customer>
Not supplied for this run: the user chose to work without voice-of-customer research. Build the buyer's messaging data as a labelled hypothesis (see <research_process>), and say so in the Assumptions.
</voice_of_customer>`;
  }
  if (builtIn) {
    return `<voice_of_customer source="${attr(VOC_LABEL)}">
The team's voice-of-customer research: what real buyers want, fear and say. Need codes (N01…) and quote row IDs (for example IN-LEN-15) point into it; the verbatim quotes table is at its end.

${VOC_PROMPT}
</voice_of_customer>`;
  }
  const full = fullText(rec!);
  const label = attr(rec!.label);
  if (full) {
    return `<voice_of_customer source="${label}">
Voice-of-customer research the user supplied for this run, instead of the team's standing analysis: what real buyers want, fear and say.

${full}
</voice_of_customer>`;
  }
  return `<voice_of_customer source="${label}" form="summary">
Voice-of-customer research the user supplied for this run, instead of the team's standing analysis. It was too long to include verbatim, so it was read in full and summarised below.

${rec!.digest ? digestText(rec!.digest) : "(not read yet)"}
</voice_of_customer>`;
}
