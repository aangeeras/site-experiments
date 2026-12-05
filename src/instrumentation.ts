/**
 * Railway / any long-running Node server: start a sweeper that re-kicks
 * workflow steps whose lease expired (crash or redeploy mid-step). On
 * Cloudflare Workers there is no long-lived process; the cron trigger in
 * wrangler.jsonc calls /api/jobs/sweep instead.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.DEPLOY_TARGET === "cloudflare") return;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;

  const { sweep } = await import("./lib/workflow/driver");
  const run = () =>
    sweep()
      .then((n) => n > 0 && console.log(`[sweeper] re-kicked ${n} stalled step(s)`))
      .catch((e) => console.error("[sweeper] failed:", e instanceof Error ? e.message : e));
  setTimeout(run, 5_000);
  setInterval(run, 60_000);
}
