import { NextResponse } from "next/server";
import { requireUserOrToken } from "@/lib/auth";
import { createServiceSupabase } from "@/lib/supabase/service";
import { teardownMarkdown } from "@/lib/workflow/teardown/markdown";
import type { Teardown } from "@/lib/workflow/teardown/schemas";

/** The teardown in the master prompt's output format, as Markdown. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const caller = await requireUserOrToken(req);
  if (caller instanceof NextResponse) return caller;
  const { id } = await ctx.params;
  const { data: exp } = await createServiceSupabase().from("experiments").select("title, assessment").eq("id", id).maybeSingle();
  const t = exp?.assessment as Teardown | null;
  if (!t || t.version !== 1) return NextResponse.json({ error: "No teardown for this experiment" }, { status: 404 });
  const download = new URL(req.url).searchParams.get("download") === "1";
  return new NextResponse(teardownMarkdown(t, exp?.title ?? undefined), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      ...(download ? { "content-disposition": `attachment; filename="teardown-${id.slice(0, 8)}.md"` } : {}),
    },
  });
}
