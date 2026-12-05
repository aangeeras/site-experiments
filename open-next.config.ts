import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every page is dynamic (force-dynamic + per-user data), so no incremental
// cache is configured.
export default defineCloudflareConfig({});
