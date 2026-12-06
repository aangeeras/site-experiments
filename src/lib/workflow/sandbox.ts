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
  arm: Arm | "C";
  track: boolean;
  label?: string;
  nonce?: string;
  /** Reviewer previews only: outline these blocks and give them anchors #xp-chg-1, #xp-chg-2… */
  highlight?: string[];
  /** The next steps that count as a conversion (destination hrefs); without them only the primary CTA counts. */
  targets?: { platform?: string; sales?: string };
}): string {
  const $ = cheerio.load(opts.html);
  // Sample-image boxes are for reviewers only (labelled previews): the public
  // sandbox page, tracked or rolled out, never shows them.
  if (!opts.label) $("[data-xp-note]").remove();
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
      // New versions (B, C): what changed, in green. Before (A): what will change, a light red dashed outline.
      opts.arm !== "A"
        ? `<style data-xp-highlight>${sel}{outline:3px solid #16a34a!important;outline-offset:4px;border-radius:4px;box-shadow:0 0 0 8px rgba(22,163,74,.18)!important;scroll-margin-top:160px}</style>`
        : `<style data-xp-highlight>${sel}{outline:2px dashed #dc2626!important;outline-offset:4px;border-radius:4px;scroll-margin-top:160px}</style>`
    );
    opts.highlight.forEach((id, i) => {
      const el = $(`[data-xp-id="${id}"]`).first();
      if (el.length && !el.attr("id")) el.attr("id", `xp-chg-${i + 1}`);
      else if (el.length) el.before(`<span id="xp-chg-${i + 1}" style="display:block;scroll-margin-top:160px"></span>`);
    });
  }
  if (!opts.track && opts.nonce) {
    // Reviewer previews in step 4: report how far the page is scrolled and accept
    // "scroll to" from the app, so Before and After can scroll together. The
    // frame has no same-origin access; this only talks through postMessage.
    $("body").append(`<script nonce="${opts.nonce}">(function(){var S=null,lock=0;
function big(e){return e&&e.scrollHeight-e.clientHeight>200}
function find(){if(S&&big(S))return S;var d=document.scrollingElement;if(big(d))return S=d;var best=null;
[].forEach.call(document.querySelectorAll("body *"),function(e){var o=getComputedStyle(e).overflowY;if((o=="auto"||o=="scroll")&&big(e)&&(!best||e.scrollHeight>best.scrollHeight))best=e});return S=best||d}
function ratio(e){var h=e.scrollHeight-e.clientHeight;return h>0?e.scrollTop/h:0}
document.addEventListener("scroll",function(ev){if(Date.now()<lock)return;var t=ev.target===document?document.scrollingElement:ev.target;if(!big(t))return;S=t;parent.postMessage({xp:"scroll",r:ratio(t)},"*")},true);
addEventListener("message",function(ev){var d=ev.data;if(!d||d.xp!=="scrollTo")return;var e=find();lock=Date.now()+400;e.scrollTo({top:d.r*(e.scrollHeight-e.clientHeight),behavior:"instant"})});
addEventListener("load",function(){parent.postMessage({xp:"scroll",r:ratio(find())},"*")})})();</script>`);
  }
  if (opts.label) {
    $("body").prepend(
      `<div style="position:fixed;bottom:12px;right:12px;z-index:2147483647;font:12px ui-monospace,monospace;background:#111;color:#fff;padding:6px 10px;border-radius:6px;opacity:.85">${opts.label}</div>`
    );
  }
  if (opts.track && (opts.primaryCtaId || opts.targets)) {
    const cfg = JSON.stringify({ id: opts.experimentId, cta: opts.primaryCtaId, targets: opts.targets ?? null });
    // Conversion: a click on the primary CTA, or (with targets) on any button or
    // link to either destination, reported with its kind and section. Sections
    // are the page's main headings (h1/h2), numbered top to bottom; each one a
    // visitor scrolls to is reported once.
    $("body").append(`<script${opts.nonce ? ` nonce="${opts.nonce}"` : ""}>(function(){var c=${cfg};
function norm(h){try{var u=new URL(h,location.href);return u.pathname.replace(/\\/+$/,"")+u.search}catch(_){return h}}
var T={};if(c.targets){for(var k in c.targets){if(c.targets[k])T[norm(c.targets[k])]=k}}
var H=[].slice.call(document.querySelectorAll("h1,h2"));
function sectionOf(el){var i=-1;for(var j=0;j<H.length;j++){if(H[j]===el||H[j].compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)i=j;else break}return i}
function label(i){return i<0?"top of page":(H[i].textContent||"").replace(/\\s+/g," ").trim().slice(0,80)}
function send(path,body){var url="/api/x/"+c.id+"/"+path;var data=JSON.stringify(body);var ok=false;try{ok=navigator.sendBeacon(url,data)}catch(_){}
if(!ok){fetch(url,{method:"POST",keepalive:true,credentials:"include",body:data})}}
document.addEventListener("click",function(e){var t=e.target;if(!t||!t.closest)return;var el=t.closest("a[href],[data-xp-id]");if(!el)return;
var kind=null;var href=el.getAttribute("href");
if(href&&T[norm(href)])kind=T[norm(href)];else if(c.cta&&el.getAttribute("data-xp-id")===c.cta)kind=c.targets?"platform":"";
if(kind===null)return;var s=sectionOf(el);
send("convert",{kind:kind,section:s,label:label(s)});
if(!href||href==="#convert"||href.charAt(0)==="#"){e.preventDefault();
var n=document.createElement("div");n.textContent="Conversion recorded (sandbox)";n.setAttribute("data-xp-toast","1");
n.style.cssText="position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#16a34a;color:#fff;padding:8px 14px;border-radius:6px;font:14px system-ui;z-index:2147483647";
document.body.appendChild(n);}},true);
if(c.targets&&"IntersectionObserver" in window){var seen={};var io=new IntersectionObserver(function(es){es.forEach(function(en){if(!en.isIntersecting)return;var i=H.indexOf(en.target);if(i<0||seen[i])return;seen[i]=1;io.unobserve(en.target);send("engage",{section:i,label:label(i)})})},{threshold:0.5});H.forEach(function(h){io.observe(h)})}
})();</script>`);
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

/** Records a section reached or a next-step click (secondary metrics); duplicates are ignored. */
export async function recordEngagement(
  db: SupabaseClient,
  ev: {
    experiment_id: string;
    visitor_id: string;
    arm: Arm;
    source: EventSource;
    scenario?: string | null;
    kind: "section" | "click";
    section: number;
    label: string;
    cta_kind?: "" | "platform" | "sales";
  }
): Promise<void> {
  const { error } = await db
    .from("engagement")
    .upsert({ ...ev, cta_kind: ev.cta_kind ?? "" }, { onConflict: "experiment_id,visitor_id,kind,section,cta_kind", ignoreDuplicates: true });
  if (error) throw new Error(`engagement failed: ${error.message}`);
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

/** What the tracker sends with a click or a section view: the button's kind (clicks) and the section. */
export async function readBeacon(req: Request): Promise<{ kind: "" | "platform" | "sales"; section: number; label: string }> {
  const b = (await req.text().then((t) => JSON.parse(t)).catch(() => ({}))) as Record<string, unknown>;
  const kind = b.kind === "platform" || b.kind === "sales" ? b.kind : "";
  const section = Number.isInteger(b.section) && (b.section as number) >= -1 && (b.section as number) < 500 ? (b.section as number) : -1;
  return { kind, section, label: String(b.label ?? "").slice(0, 120) };
}
