import * as cheerio from "cheerio";
import type { SupabaseClient } from "@supabase/supabase-js";
import { renderArm, ensureAssignment, recordEvent } from "./sandbox";
import type { Arm } from "./assign";

export type FunctionalCheck = {
  passed: boolean;
  ran_at: string;
  arms: Array<{
    arm: Arm;
    checks: Array<{ name: string; ok: boolean; detail?: string }>;
  }>;
  note: string;
};

/**
 * Runtime functional check of the user flow for both arms, through the same
 * render/assign/record functions real visitors hit. Events are stored with
 * source='check' so they never enter the analysis. A full-browser version of
 * this flow lives in e2e/flow.spec.ts (Playwright) and runs against any
 * deployment.
 */
export async function functionalCheck(
  db: SupabaseClient,
  opts: { experimentId: string; baselineHtml: string; variantHtml: string; primaryCtaId: string | null }
): Promise<FunctionalCheck> {
  const arms: FunctionalCheck["arms"] = [];
  const baseHref = cheerio.load(opts.baselineHtml)(`[data-xp-id="${opts.primaryCtaId}"]`).attr("href") ?? null;

  for (const arm of ["A", "B"] as const) {
    const checks: FunctionalCheck["arms"][number]["checks"] = [];
    const html = renderArm({
      html: arm === "A" ? opts.baselineHtml : opts.variantHtml,
      experimentId: opts.experimentId,
      primaryCtaId: opts.primaryCtaId,
      arm,
      track: true,
    });
    const $ = cheerio.load(html);
    const cta = $(`[data-xp-id="${opts.primaryCtaId}"]`);
    checks.push({ name: "primary CTA present", ok: !!opts.primaryCtaId && cta.length === 1, detail: cta.text().trim().slice(0, 80) });
    checks.push({
      name: "CTA destination unchanged",
      ok: (cta.attr("href") ?? null) === baseHref,
      detail: `${cta.attr("href") ?? "(none)"}`,
    });
    const script = $("script").last().html() ?? "";
    checks.push({
      name: "conversion tracker injected",
      ok: script.includes(`/api/x/`) && script.includes(String(opts.primaryCtaId)),
    });
    checks.push({ name: "arm marker", ok: $('meta[name="xp-arm"]').attr("content") === arm });

    // Exercise assignment + exposure + conversion recording end to end.
    const visitor = `check-${arm}-${crypto.randomUUID()}`;
    try {
      const got = await ensureAssignment(db, { experiment_id: opts.experimentId, visitor_id: visitor, arm, source: "check" });
      checks.push({ name: "assignment stored", ok: got === arm });
      await recordEvent(db, { experiment_id: opts.experimentId, visitor_id: visitor, arm, type: "exposure", source: "check" });
      await recordEvent(db, { experiment_id: opts.experimentId, visitor_id: visitor, arm, type: "conversion", source: "check" });
      // duplicate conversion must be ignored
      await recordEvent(db, { experiment_id: opts.experimentId, visitor_id: visitor, arm, type: "conversion", source: "check" });
      const { data, error } = await db
        .from("events")
        .select("type")
        .eq("experiment_id", opts.experimentId)
        .eq("visitor_id", visitor);
      if (error) throw new Error(error.message);
      const types = (data ?? []).map((r) => r.type).sort();
      checks.push({
        name: "exposure + conversion recorded once each",
        ok: types.length === 2 && types[0] === "conversion" && types[1] === "exposure",
        detail: types.join(","),
      });
    } catch (e) {
      checks.push({ name: "event recording", ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
    arms.push({ arm, checks });
  }
  return {
    passed: arms.every((a) => a.checks.every((c) => c.ok)),
    ran_at: new Date().toISOString(),
    arms,
    note: "Server-side check through the real render/assign/record code. Browser-level check: npm run e2e.",
  };
}
