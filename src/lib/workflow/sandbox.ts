import * as cheerio from "cheerio";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Arm } from "./assign";

// Renders an arm for the sandbox and records events. The same functions serve
// real visitors (/x/[id]), the runtime functional check, and the simulator, so
// the check exercises the real code path.

export type EventSource = "real" | "synthetic" | "check";

/** Injects the conversion tracker. Clicking the primary CTA sends a beacon,
 *  then continues to the CTA's original destination. */
export function renderArm(opts: {
  html: string;
  experimentId: string;
  primaryCtaId: string | null;
  arm: Arm;
  track: boolean;
  label?: string;
  nonce?: string;
  /** Reviewer previews only: outline these blocks and give them anchors #xp-chg-1, #xp-chg-2… */
  highlight?: string[];
}): string {
  const $ = cheerio.load(opts.html);
  $("head").append(
    `<meta name="robots" content="noindex,nofollow"><meta name="xp-arm" content="${opts.arm}">`
  );
  if (!opts.track) {
    // Reviewer previews: links open in a new tab instead of trying to load
    // the original site inside the preview frame (most sites refuse framing).
    const base = $("head base").first();
    if (base.length) base.attr("target", "_blank");
    else $("head").prepend('<base target="_blank">');
  }
  if (!opts.track && opts.highlight?.length) {
    const sel = opts.highlight.map((id) => `[data-xp-id="${id}"]`).join(",");
    $("head").append(
      // After (B): what changed, in green. Before (A): what will change, a light red dashed outline.
      opts.arm === "B"
        ? `<style data-xp-highlight>${sel}{outline:3px solid #16a34a!important;outline-offset:4px;border-radius:4px;background-color:rgba(22,163,74,.12)!important;scroll-margin-top:160px}</style>`
        : `<style data-xp-highlight>${sel}{outline:2px dashed #dc2626!important;outline-offset:4px;border-radius:4px;scroll-margin-top:160px}</style>`
    );
    opts.highlight.forEach((id, i) => {
      const el = $(`[data-xp-id="${id}"]`).first();
      if (el.length && !el.attr("id")) el.attr("id", `xp-chg-${i + 1}`);
      else if (el.length) el.before(`<span id="xp-chg-${i + 1}" style="display:block;scroll-margin-top:160px"></span>`);
    });
  }
  if (opts.label) {
    $("body").prepend(
      `<div style="position:fixed;bottom:12px;right:12px;z-index:2147483647;font:12px ui-monospace,monospace;background:#111;color:#fff;padding:6px 10px;border-radius:6px;opacity:.85">${opts.label}</div>`
    );
  }
  if (opts.track && opts.primaryCtaId) {
    const cfg = JSON.stringify({ id: opts.experimentId, cta: opts.primaryCtaId });
    $("body").append(`<script${opts.nonce ? ` nonce="${opts.nonce}"` : ""}>(function(){var c=${cfg};
document.addEventListener("click",function(e){var el=e.target&&e.target.closest&&e.target.closest('[data-xp-id="'+c.cta+'"]');if(!el)return;
var url="/api/x/"+c.id+"/convert";var ok=false;try{ok=navigator.sendBeacon(url,"1")}catch(_){}
if(!ok){fetch(url,{method:"POST",keepalive:true,credentials:"include"})}
var href=el.getAttribute("href");if(!href||href==="#convert"||href.charAt(0)==="#"){e.preventDefault();
var t=document.createElement("div");t.textContent="Conversion recorded (sandbox)";t.setAttribute("data-xp-toast","1");
t.style.cssText="position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#16a34a;color:#fff;padding:8px 14px;border-radius:6px;font:14px system-ui;z-index:2147483647";
document.body.appendChild(t);}},true);})();</script>`);
  }
  return $.html();
}

/** CSP for sandbox pages: only our own tracker script (by nonce) may run;
 *  styles/images/fonts from anywhere so captured pages still look right. */
export function sandboxCsp(nonce: string | null): string {
  return [
    "default-src 'none'",
    nonce ? `script-src 'nonce-${nonce}'` : "script-src 'none'",
    "style-src * 'unsafe-inline'",
    "img-src * data: blob:",
    "font-src * data:",
    "media-src *",
    "connect-src 'self'",
    "form-action 'none'",
    "base-uri *",
    "frame-ancestors 'self'",
  ].join("; ");
}

/** Returns the visitor's arm, creating the assignment if new (idempotent). */
export async function ensureAssignment(
  db: SupabaseClient,
  row: { experiment_id: string; visitor_id: string; arm: Arm; source: EventSource; scenario?: string | null }
): Promise<Arm> {
  const { error } = await db.from("assignments").upsert(row, { onConflict: "experiment_id,visitor_id", ignoreDuplicates: true });
  if (error) throw new Error(`assignment failed: ${error.message}`);
  const { data, error: rErr } = await db
    .from("assignments")
    .select("arm")
    .eq("experiment_id", row.experiment_id)
    .eq("visitor_id", row.visitor_id)
    .single();
  if (rErr || !data) throw new Error(`assignment read failed: ${rErr?.message}`);
  return data.arm as Arm;
}

/** Records one exposure/conversion per visitor (duplicates are ignored). */
export async function recordEvent(
  db: SupabaseClient,
  ev: { experiment_id: string; visitor_id: string; arm: Arm; type: "exposure" | "conversion"; source: EventSource; scenario?: string | null }
): Promise<void> {
  const { error } = await db
    .from("events")
    .upsert(ev, { onConflict: "experiment_id,visitor_id,type", ignoreDuplicates: true });
  if (error) throw new Error(`event failed: ${error.message}`);
}
