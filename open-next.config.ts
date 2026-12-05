import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every page is dynamic (force-dynamic + per-user data), so no incremental
// cache is configured.
const config = defineCloudflareConfig({});

// OpenNext runs the Next.js build itself. Call next directly rather than
// `npm run build`, because on Cloudflare `npm run build` runs OpenNext
// (scripts/build.mjs) and would loop.
config.buildCommand = "npx next build";

export default config;
