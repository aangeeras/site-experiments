import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { kick } from "@/lib/workflow/driver";
import { addCtaToBaseline } from "@/lib/workflow/add-cta";
import { TeardownRequestSchema, defaultRequestFor } from "@/lib/workflow/teardown/request";
import { VOC_MAX_CHARS, vocChoiceRecord, vocConnected } from "@/lib/voc";
import { sheetsToText, xlsxToSheets } from "@/lib/xlsx-text";
import { findPersona } from "@/lib/workflow/personas";

const Body = z
  .object({
    icp_id: z.string().min(1),
    // The industry for version C (an ICP id). With it, the teardown and version
    // B are written for the business buyer in any industry.
    industry: z.string().min(1).optional(),
    intended_action: z.string().min(3).max(200),
    // Either an existing CTA block on the page…
    primary_cta_id: z.string().min(1).optional(),
    // …or, when the page has none, the label of a button to add to both arms.
    new_cta_text: z.string().trim().min(2).max(60).optional(),
    // Optional <teardown_request> fields from the master prompt.
    teardown_request: TeardownRequestSchema.partial().optional(),
    // Voice of customer for this run: the connected analysis, the user's own
    // (pasted text, or an attached .xlsx as base64), or none.
    voc: z
      .object({
        choice: z.enum(["connected", "upload", "none"]),
        text: z.string().max(VOC_MAX_CHARS * 2).optional(),
        xlsx_base64: z.string().max(12_000_000).optional(),
        file_name: z.string().max(200).optional(),
      })
      .optional(),
  })
  .refine((b) => !!b.primary_cta_id !== !!b.new_cta_text, {
    message: "Give either primary_cta_id or new_cta_text",
  });

/** The person's answers to "which ICP?" and "which action?". Starts the
 *  assess → generate → verify steps, which stop at awaiting_approval. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
  const { icp_id, intended_action, new_cta_text } = parsed.data;
  let primary_cta_id = parsed.data.primary_cta_id ?? null;

  const db = createServiceSupabase();
  const { data: exp } = await db.from("experiments").select("status, detected, input_kind, input_ref").eq("id", id).maybeSingle();
  if (!exp) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // Empty fields fall back to the master prompt's own defaults for its page.
  const given = TeardownRequestSchema.parse(parsed.data.teardown_request ?? {});
  const defaults = defaultRequestFor(exp.input_kind === "url" ? exp.input_ref : null);
  const teardown_request = {
    ...given,
    company_context: given.company_context.trim() || defaults.company_context || "",
  } as Record<string, unknown>;
  if (exp.status !== "needs_input") return NextResponse.json({ error: "Experiment is not waiting for answers" }, { status: 409 });

  // Default: the connected analysis when there is one.
  const connected = vocConnected();
  const vocIn = parsed.data.voc ?? { choice: connected ? "connected" : "none" };
  if (vocIn.choice === "connected" && !connected) {
    return NextResponse.json({ error: "No voice-of-customer file is connected. Add one to prompts/voc/." }, { status: 400 });
  }
  let vocText = vocIn.text ?? "";
  if (vocIn.choice === "upload" && vocIn.xlsx_base64) {
    try {
      vocText = sheetsToText(xlsxToSheets(Uint8Array.from(atob(vocIn.xlsx_base64), (c) => c.charCodeAt(0))));
    } catch {
      return NextResponse.json({ error: "Couldn't read that spreadsheet. Export it as .xlsx or .csv and try again." }, { status: 400 });
    }
  }
  if (vocIn.choice === "upload" && vocText.trim().length < 20) {
    return NextResponse.json({ error: "The voice-of-customer analysis you gave is empty" }, { status: 400 });
  }
  // After v2's reader: an industry and buyer group ("real-estate:executive"),
  // whose icp_id is that industry's row in the older ICP table; or, from older
  // clients, an ICP id itself.
  const persona = findPersona(parsed.data.industry);
  if (parsed.data.industry && !persona && parsed.data.industry !== icp_id) {
    return NextResponse.json({ error: "industry must be an industry and buyer group, or match icp_id" }, { status: 400 });
  }
  if (persona && persona.industry.icp_id !== icp_id) {
    return NextResponse.json({ error: "icp_id must be the industry's ICP" }, { status: 400 });
  }
  const voc = vocChoiceRecord({ choice: vocIn.choice, text: vocText, label: vocIn.file_name ? `Uploaded: ${vocIn.file_name}` : vocIn.choice === "upload" ? "Pasted for this run" : undefined });
  const { data: icp } = await db.from("icps").select("id").eq("id", icp_id).eq("active", true).maybeSingle();
  if (!icp) return NextResponse.json({ error: "Unknown ICP" }, { status: 400 });
  const { data: snap } = await db.from("page_snapshots").select("html, blocks").eq("experiment_id", id).maybeSingle();
  if (!snap) return NextResponse.json({ error: "Baseline missing" }, { status: 500 });

  let detected = exp.detected;
  if (new_cta_text) {
    // Changes the baseline, so it happens before any rating/variant/approval.
    const added = await addCtaToBaseline(snap.html, new_cta_text);
    const { error } = await db
      .from("page_snapshots")
      .update({ html: added.html, blocks: added.blocks, sha256: added.sha256 })
      .eq("experiment_id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    primary_cta_id = added.ctaId;
    detected = {
      ...(detected ?? {}),
      ctas: [{ id: added.ctaId, text: new_cta_text, href: "#convert", added: true }],
      block_count: added.blocks.length,
    };
  } else {
    const ok = ((snap.blocks as Array<{ id: string; kind: string }>) ?? []).some((b) => b.id === primary_cta_id && b.kind === "cta");
    if (!ok) return NextResponse.json({ error: "primary_cta_id must be a CTA block on the page" }, { status: 400 });
  }

  const { data, error } = await db
    .from("experiments")
    .update({
      icp_id,
      intended_action,
      primary_cta_id,
      detected,
      teardown_request: { ...teardown_request, voc, ...(parsed.data.industry ? { industry: parsed.data.industry } : {}) },
      status: "assessing",
      pending_step: "assess",
      lease_until: null,
      attempts: 0,
      error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("status", "needs_input")
    .select("id")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Experiment is not waiting for answers" }, { status: 409 });
  await kick(id);
  return NextResponse.json({ ok: true, status: "assessing", primary_cta_id });
}
