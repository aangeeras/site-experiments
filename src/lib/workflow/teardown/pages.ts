import "server-only";
import * as cheerio from "cheerio";
import { assertFetchableUrl } from "../capture";

// Research-process step 3 and 5: follow the primary CTA one step and read any
// extra pages in scope. Inspect only: nothing is submitted, no account made.

export type FormField = { tag: string; type: string; label: string | null; placeholder: string | null; required: boolean; name: string | null };
export type InspectedPage = {
  url: string;
  role: "post_cta" | "additional" | "landing";
  ok: boolean;
  status: string;
  title: string;
  behind_login: boolean;
  forms: Array<{ fields: FormField[]; submit: string | null; nearby_text: string }>;
  text_excerpt: string;
};

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 site-experiments";

export async function inspectPage(rawUrl: string, role: InspectedPage["role"]): Promise<InspectedPage> {
  const empty = (status: string, url = rawUrl): InspectedPage => ({
    url, role, ok: false, status, title: "", behind_login: false, forms: [], text_excerpt: "",
  });
  let u: URL;
  try {
    u = assertFetchableUrl(rawUrl);
  } catch (e) {
    return empty(`not fetched: ${e instanceof Error ? e.message : e}`);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(u, { signal: ctrl.signal, redirect: "follow", headers: { "user-agent": UA, accept: "text/html" } });
    const finalUrl = res.url || u.toString();
    if (!res.ok) return empty(`HTTP ${res.status}`, finalUrl);
    if (!(res.headers.get("content-type") ?? "").includes("html")) return empty("not an HTML page", finalUrl);
    const html = (await res.text()).slice(0, 2_000_000);
    return summarizeHtml(html, finalUrl, role, "fetched (server HTML only; forms rendered by JavaScript will not appear)");
  } catch (e) {
    return empty(e instanceof Error && e.name === "AbortError" ? "timed out" : `failed: ${e instanceof Error ? e.message : e}`);
  } finally {
    clearTimeout(timer);
  }
}

/** Summarises a page's forms and text (also used for the landing page itself). */
export function summarizeHtml(html: string, url: string, role: InspectedPage["role"], status: string): InspectedPage {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg").remove();
  const forms = $("form")
    .slice(0, 3)
    .map((_, f) => {
      const form = $(f);
      const fields: FormField[] = form
        .find("input, select, textarea")
        .filter((_, el) => !["hidden", "submit", "button"].includes(($(el).attr("type") ?? "").toLowerCase()))
        .slice(0, 30)
        .map((_, el) => {
          const e = $(el);
          const id = e.attr("id");
          const label =
            (id && $(`label[for="${id}"]`).first().text().trim()) || e.closest("label").text().trim() || e.attr("aria-label") || null;
          const tag = (el as { tagName?: string }).tagName ?? "input";
          return {
            tag,
            type: e.attr("type") ?? tag,
            label: label ? label.replace(/\s+/g, " ").slice(0, 80) : null,
            placeholder: e.attr("placeholder") ?? null,
            required: e.is("[required]") || e.attr("aria-required") === "true",
            name: e.attr("name") ?? null,
          };
        })
        .get();
      const submit = form.find('button, input[type="submit"]').last();
      return {
        fields,
        submit: (submit.text() || submit.attr("value") || "").trim().slice(0, 60) || null,
        nearby_text: form.parent().text().replace(/\s+/g, " ").trim().slice(0, 600),
      };
    })
    .get();
  const bodyText = $("body").text().replace(/\s+/g, " ").trim();
  const behind_login =
    $('input[type="password"]').length > 0 || /\b(sign in|log in|login)\b/i.test($("title").text() + " " + $("h1").first().text());
  return { url, role, ok: true, status, title: $("title").text().trim().slice(0, 140), behind_login, forms, text_excerpt: bodyText.slice(0, 2500) };
}

export function pageForPrompt(p: InspectedPage): string {
  if (!p.ok) return `[${p.role}] ${p.url}: could not be inspected (${p.status}).`;
  const forms = p.forms.length
    ? p.forms
        .map(
          (f, i) =>
            `  Form ${i + 1}: submit "${f.submit ?? "?"}"; fields: ${f.fields
              .map((x) => `${x.label ? `"${x.label}"` : "(no label)"} ${x.type}${x.required ? " required" : ""}${x.placeholder ? ` placeholder="${x.placeholder}"` : ""}`)
              .join("; ")}\n  Text near form: ${f.nearby_text}`
        )
        .join("\n")
    : "  No <form> in the server HTML.";
  return `[${p.role}] ${p.url} (title: ${p.title})${p.behind_login ? " LOOKS LIKE A LOGIN WALL" : ""}\n${forms}\n  Page text (excerpt): ${p.text_excerpt.slice(0, 1500)}`;
}
