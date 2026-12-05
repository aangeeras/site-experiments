// `npm run build`. On Cloudflare Workers Builds (which sets WORKERS_CI=1) this
// produces the Worker bundle with OpenNext, so the default "npm run build" +
// "npx wrangler deploy" commands work. Everywhere else (Railway, local) it is
// a plain `next build`. Force either with BUILD_TARGET=cloudflare|next.
import { spawnSync } from "node:child_process";

const target =
  process.env.BUILD_TARGET ?? (process.env.WORKERS_CI === "1" || process.env.DEPLOY_TARGET === "cloudflare" ? "cloudflare" : "next");
const [cmd, args] = target === "cloudflare" ? ["npx", ["opennextjs-cloudflare", "build"]] : ["npx", ["next", "build"]];
console.log(`build target: ${target} → ${cmd} ${args.join(" ")}`);
const r = spawnSync(cmd, args, { stdio: "inherit" });
process.exit(r.status ?? 1);
