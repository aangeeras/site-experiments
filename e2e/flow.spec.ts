import { test, expect, type APIRequestContext } from "@playwright/test";
import { join } from "node:path";

// Full user flow in a real browser, against a real deployment with real
// Supabase + OpenRouter (+ Jev unless JEV_MODE=mock on the server).
// Needs E2E_PASSWORD (the shared team login).

const password = process.env.E2E_PASSWORD;
test.skip(!password, "Set E2E_PASSWORD to run the end-to-end flow");

async function status(request: APIRequestContext, id: string) {
  const r = await request.get(`/api/experiments/${id}`);
  return (await r.json()) as { status: string; error?: string; current_revision_id?: string };
}

test("upload → ICP → rating → variant → approval gate → A/B → findings", async ({ page, browser }) => {
  // Sign in
  await page.goto("/login");
  await page.getByLabel(/password/i).fill(password!);
  await page.getByRole("button", { name: /sign in|enter|continue/i }).click();
  await page.waitForURL(/\/experiments/);

  // 1. Input: upload the fixture HTML
  await page.goto("/experiments/new");
  await page.setInputFiles('input[type="file"]', join(__dirname, "fixtures/acme.html"));
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForURL(/\/experiments\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").pop()!;

  // 2. Questions: pick the first ICP and the "Book a demo" CTA
  await page.locator('input[name="icp"]').first().check({ force: true });
  await page.getByRole("button", { name: "Book a demo" }).click();
  await page.getByRole("button", { name: "Rate this page" }).click();

  // 3-4. Wait for rating + variant + checks
  await expect
    .poll(async () => (await status(page.request, id)).status, { timeout: 200_000, intervals: [3000] })
    .toBe("awaiting_approval");
  await page.reload();
  await expect(page.getByText("Overall for this ICP")).toBeVisible();
  await expect(page.getByText("Projection, not evidence").first()).toBeVisible();

  // Not active before approval: sandbox serves baseline with no tracker
  const anon = await browser.newContext();
  const pre = await anon.request.get(`/x/${id}`);
  expect(await pre.text()).not.toContain("/api/x/");

  // Approval is bound to the content hash: a stale hash is refused
  const stale = await page.request.post(`/api/experiments/${id}/decision`, {
    data: { action: "approve", content_hash: "0".repeat(64) },
  });
  expect(stale.status()).toBe(409);
  // The CLI token can never approve (no cookie → 401)
  const tokenOnly = await anon.request.post(`/api/experiments/${id}/decision`, {
    data: { action: "approve", content_hash: "0".repeat(64) },
  });
  expect(tokenOnly.status()).toBe(401);

  // 5. Approve in the UI
  await page.getByRole("button", { name: /^Approve revision/ }).click();
  await expect.poll(async () => (await status(page.request, id)).status).toBe("active");

  // 6. Real visitor: stable arm, exposure recorded, CTA click converts
  const visitor = await anon.newPage();
  await visitor.goto(`/x/${id}`);
  const arm1 = await visitor.locator('meta[name="xp-arm"]').getAttribute("content");
  await visitor.reload();
  expect(await visitor.locator('meta[name="xp-arm"]').getAttribute("content")).toBe(arm1);
  await visitor.getByText(/demo|walkthrough|book|talk|call/i).first().click();
  await expect(visitor.locator("[data-xp-toast]")).toBeVisible();

  // Synthetic scenarios + findings
  for (const scenario of ["clear", "inconclusive"]) {
    const r = await page.request.post(`/api/experiments/${id}/simulate`, { data: { scenario } });
    expect(r.ok()).toBeTruthy();
  }
  await page.reload();
  await expect(page.getByText("SYNTHETIC: clear win for B")).toBeVisible();
  await expect(page.getByText("ship_b").first()).toBeVisible();
  await expect(page.getByText("inconclusive").first()).toBeVisible();
  const md = await (await page.request.get(`/api/experiments/${id}/findings`)).text();
  expect(md).toContain("REAL visitors");
  expect(md).toContain("SYNTHETIC: clear win for B");
  await anon.close();
});
