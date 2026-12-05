import { NextResponse } from "next/server";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { capture, type CaptureInput } from "@/lib/workflow/capture";
import { backend } from "@/lib/backend";
import { D1_MAX_VALUE_BYTES } from "@/lib/d1-db";

const MAX_UPLOAD = 4 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

async function readInput(req: Request): Promise<CaptureInput> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await req.json()) as { kind?: string; url?: string; text?: string; html?: string };
    if (body.url) return { kind: "url", url: body.url };
    if (body.html) return { kind: "html", html: body.html };
    if (body.text) return { kind: "text", text: body.text };
    throw new Error("Provide url, html or text");
  }
  const form = await req.formData();
  const url = form.get("url");
  if (typeof url === "string" && url.trim()) return { kind: "url", url: url.trim() };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Provide a link or a file");
  if (file.size > MAX_UPLOAD) throw new Error("File is larger than 4 MB");
  const name = file.name;
  if (IMAGE_TYPES.includes(file.type)) {
    const b64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    return { kind: "image", dataUrl: `data:${file.type};base64,${b64}`, filename: name };
  }
  const text = await file.text();
  if (/\.html?$/i.test(name) || file.type === "text/html" || /^\s*<(!doctype|html)/i.test(text)) {
    return { kind: "html", html: text, filename: name };
  }
  return { kind: "text", text, filename: name };
}

/** Start a workflow: capture the page, then stop at needs_input so the person
 *  can choose the ICP and the intended action. */
export async function POST(req: Request) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;

  let input: CaptureInput;
  try {
    input = await readInput(req);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }

  let cap;
  try {
    cap = await capture(input);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 422 });
  }

  const db = createServiceSupabase();
  const { data: exp, error } = await db
    .from("experiments")
    .insert({
      title: cap.title,
      input_kind: input.kind,
      input_ref: input.kind === "url" ? input.url : (input as { filename?: string }).filename ?? null,
      status: "needs_input",
      detected: cap.detected,
      created_by: caller.kind === "user" ? caller.userId : null,
    })
    .select("id")
    .single();
  if (error || !exp) return NextResponse.json({ error: error?.message ?? "insert failed" }, { status: 500 });

  const { error: sErr } = await db.from("page_snapshots").insert({
    experiment_id: exp.id,
    html: cap.html,
    blocks: cap.blocks,
    sha256: cap.sha256,
    source_note: cap.sourceNote,
    // D1 stores at most ~2 MB per value; a larger screenshot is only a
    // thumbnail on the experiment page, so it is dropped rather than failing.
    image_data_url:
      backend() === "d1" && (cap.imageDataUrl?.length ?? 0) > D1_MAX_VALUE_BYTES ? null : (cap.imageDataUrl ?? null),
  });
  if (sErr) {
    await db.from("experiments").delete().eq("id", exp.id);
    return NextResponse.json({ error: sErr.message }, { status: 500 });
  }

  const { data: icps } = await db.from("icps").select("id, name, description").eq("active", true).order("sort");
  return NextResponse.json({
    id: exp.id,
    status: "needs_input",
    title: cap.title,
    detected: cap.detected,
    icps,
    next: `/experiments/${exp.id}`,
  });
}
