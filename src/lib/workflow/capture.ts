import "server-only";
import { jsonCall, type LlmUsage } from "@/lib/llm";
import { sha256Hex } from "@/lib/hash";
import { extractBlocks, pageFromBlocks, textToBlocks, type Block } from "./blocks";
import { ImageExtractionSchema, type Detected } from "./schemas";

export type InputKind = "url" | "html" | "text" | "image";

export type CaptureInput =
  | { kind: "url"; url: string }
  | { kind: "html"; html: string; filename?: string }
  | { kind: "text"; text: string; filename?: string }
  | { kind: "image"; dataUrl: string; filename?: string };

export type Captured = {
  html: string;
  blocks: Block[];
  sha256: string;
  sourceNote: string;
  imageDataUrl?: string;
  detected: Detected;
  title: string;
  llm?: LlmUsage;
};

const MAX_HTML_BYTES = 3_000_000;
const FETCH_TIMEOUT_MS = 20_000;

/** Only http(s) to public hosts; blocks the obvious SSRF targets. */
export function assertFetchableUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Not a valid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http(s) URLs are supported");
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "[::1]" ||
    host.startsWith("[fc") ||
    host.startsWith("[fd")
  ) {
    throw new Error("Private or local addresses are not allowed");
  }
  return u;
}

async function fetchHtml(url: URL): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      redirect: "follow",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 site-experiments",
        accept: "text/html,application/xhtml+xml",
      },
    });
    if (!res.ok) throw new Error(`Fetching the page returned HTTP ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("html")) throw new Error(`URL did not return HTML (content-type: ${type || "none"})`);
    const text = await res.text();
    if (text.length > MAX_HTML_BYTES) throw new Error("Page is larger than 3 MB");
    return text;
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw new Error("Fetching the page timed out after 20s");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** CTA choices for the person: one per label (preferring the copy that has a
 *  link), in-page buttons before header/nav ones, page order otherwise. */
export function detectCtas(blocks: Block[]) {
  const byLabel = new Map<string, Block>();
  for (const b of blocks.filter((x) => x.kind === "cta")) {
    const key = b.text.toLowerCase();
    const prev = byLabel.get(key);
    if (!prev || (!prev.href && b.href) || (prev.nav && !b.nav && !!b.href === !!prev.href)) byLabel.set(key, b);
  }
  return [...byLabel.values()]
    .sort((a, b) => Number(!!a.nav) - Number(!!b.nav) || a.order - b.order)
    .slice(0, 16)
    .map((b) => ({ id: b.id, text: b.text, href: b.href }));
}

function detect(blocks: Block[], title: string): Detected {
  return {
    ctas: detectCtas(blocks),
    page_title: title,
    block_count: blocks.length,
  };
}

function titleOf(html: string, blocks: Block[], fallback: string): string {
  const m = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  return (m?.[1]?.trim() || blocks.find((b) => b.kind === "heading")?.text || fallback).slice(0, 140);
}

export async function capture(input: CaptureInput): Promise<Captured> {
  let html: string;
  let sourceNote: string;
  let imageDataUrl: string | undefined;
  let llm: LlmUsage | undefined;
  let baseUrl: string | undefined;

  switch (input.kind) {
    case "url": {
      const u = assertFetchableUrl(input.url);
      html = await fetchHtml(u);
      baseUrl = u.toString();
      sourceNote = `Fetched from ${u.toString()} (server-side HTML; scripts removed)`;
      break;
    }
    case "html": {
      html = input.html;
      sourceNote = `Uploaded HTML file${input.filename ? ` (${input.filename})` : ""}`;
      break;
    }
    case "text": {
      const blocks = textToBlocks(input.text);
      if (blocks.length === 0) throw new Error("The text file is empty");
      html = pageFromBlocks(blocks, {
        title: blocks[0].text.slice(0, 80),
        banner: "Page rendered from an uploaded text file",
      });
      sourceNote = `Uploaded text file${input.filename ? ` (${input.filename})` : ""}, rendered into a plain page`;
      break;
    }
    case "image": {
      // Runtime model step: a vision model reads the screenshot into blocks.
      const { data, usage } = await jsonCall({
        schema: ImageExtractionSchema,
        system:
          "You transcribe a screenshot of a web page into its content blocks, top to bottom. Copy text exactly as written; never invent or improve copy. Mark buttons and button-like links as kind 'cta'. Skip navigation menus, cookie banners and footers.",
        user: 'Return {"page_title": string, "blocks": [{"kind": "heading"|"paragraph"|"cta"|"list_item"|"quote", "text": string, "level"?: 1-4}], "notes"?: string}.',
        images: [input.dataUrl],
        temperature: 0,
      });
      llm = usage;
      imageDataUrl = input.dataUrl;
      html = pageFromBlocks(
        data.blocks.map((b) => ({ ...b, href: b.kind === "cta" ? "#convert" : undefined })),
        { title: data.page_title, banner: "Reconstructed from a screenshot. Layout is approximate; text is transcribed." }
      );
      sourceNote = `Screenshot${input.filename ? ` (${input.filename})` : ""}, transcribed by ${usage.model} and rebuilt as a plain page`;
      break;
    }
  }

  const { html: tagged, blocks } = extractBlocks(html, baseUrl);
  if (blocks.length === 0) {
    throw new Error(
      "No readable content found. If the page renders with JavaScript, upload a screenshot or the saved HTML instead."
    );
  }
  const title = titleOf(tagged, blocks, "Untitled page");
  return {
    html: tagged,
    blocks,
    sha256: await sha256Hex(tagged),
    sourceNote,
    imageDataUrl,
    detected: detect(blocks, title),
    title,
    llm,
  };
}
