import { defineConfig } from "@playwright/test";

// Runs against any deployment: local (`npm run dev`), Railway or Cloudflare.
//   BASE_URL=https://… E2E_PASSWORD=… npm run e2e
export default defineConfig({
  testDir: "e2e",
  timeout: 240_000,
  use: { baseURL: process.env.BASE_URL || "http://localhost:3000", trace: "retain-on-failure" },
  reporter: [["list"]],
});
