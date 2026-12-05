/**
 * One command to start the workflow. Talks to a running deployment (local,
 * Railway or Cloudflare) over HTTP with WORKFLOW_API_TOKEN.
 *
 *   npm run improve -- --url https://example.com
 *   npm run improve -- --file ./landing.png            (image, .html or .txt)
 *   npm run improve -- --url https://example.com --icp placeholder-revops --cta b12
 *
 * It captures the page, asks which ICP and which CTA (or takes --icp/--cta),
 * then waits while the agent rates the page and builds + checks a variant.
 * It stops at the approval checkpoint and prints the link: approving,
 * rejecting and rollout can only be done by a signed-in person in the app.
 */
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { createInterface } from "node:readline/promises";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const APP = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
const TOKEN = process.env.WORKFLOW_API_TOKEN;

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(`${APP}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${body.error ?? `HTTP ${res.status}`}`);
  return body;
}

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".html": "text/html",
  ".htm": "text/html",
  ".txt": "text/plain",
  ".md": "text/plain",
};

async function main() {
  if (!TOKEN) throw new Error("Set WORKFLOW_API_TOKEN (same value as the server's)");
  const url = arg("url");
  const file = arg("file");
  if (!url && !file) throw new Error("Pass --url <link> or --file <path>");

  console.log(`→ Reading ${url ?? file} …`);
  let created;
  if (url) {
    created = await api("/api/experiments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
  } else {
    const fd = new FormData();
    const type = MIME[extname(file!).toLowerCase()] ?? "text/plain";
    fd.set("file", new Blob([readFileSync(file!)], { type }), basename(file!));
    created = await api("/api/experiments", { method: "POST", body: fd });
  }
  console.log(`  "${created.title}" · ${created.detected.block_count} blocks · experiment ${created.id}`);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let icp = arg("icp");
  if (!icp) {
    console.log("\nWhich ICP is this page for?");
    created.icps.forEach((x: { id: string; name: string }, i: number) => console.log(`  ${i + 1}. ${x.name}`));
    const n = Number(await rl.question("Choose a number: "));
    icp = created.icps[n - 1]?.id;
    if (!icp) throw new Error("No such ICP");
  }
  let cta = arg("cta");
  const ctas: Array<{ id: string; text: string }> = created.detected.ctas;
  if (!ctas.length) throw new Error("No CTA detected on the page; nothing to measure.");
  if (!cta) {
    console.log("\nWhich action counts as a conversion?");
    ctas.forEach((c, i) => console.log(`  ${i + 1}. ${c.text}  [${c.id}]`));
    const n = Number(await rl.question("Choose a number: "));
    cta = ctas[n - 1]?.id;
    if (!cta) throw new Error("No such CTA");
  }
  rl.close();
  const ctaText = ctas.find((c) => c.id === cta)?.text ?? cta;
  await api(`/api/experiments/${created.id}/answers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ icp_id: icp, primary_cta_id: cta, intended_action: arg("action") ?? `Click "${ctaText}"` }),
  });

  let last = "";
  for (;;) {
    await new Promise((r) => setTimeout(r, 2500));
    const s = await api(`/api/experiments/${created.id}`);
    if (s.status !== last) {
      console.log(`  status: ${s.status}${s.pending_step ? ` (${s.pending_step})` : ""}`);
      last = s.status;
    }
    if (s.status === "failed") throw new Error(s.error ?? "workflow failed");
    if (s.status === "awaiting_approval") break;
  }
  console.log(`\n✋ Paused for human approval. Review the rating, diff, checks and projection, then approve or reject:\n   ${APP}/experiments/${created.id}\n`);
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
