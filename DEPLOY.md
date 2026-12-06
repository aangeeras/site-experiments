# Deploying

The same code deploys to **Railway** (a long-running Node server) or **Cloudflare Workers** (via OpenNext). `DEPLOY_TARGET` picks how workflow steps run. Nothing else changes.

| | Railway | Cloudflare Workers |
|---|---|---|
| Runs steps | in the server process, one after another | one Queue message per step (`WORKFLOW_QUEUE`) |
| Restarts stalled steps | `instrumentation.ts` timer, every 60s | cron trigger, every 2 min → `/api/jobs/sweep` |
| Lock | `experiments.lease_until` via `claim_step()` (database) | same |
| Build | `next build` / `next start` | `npm run cf:deploy` (OpenNext) |

## 1. Database
- **Cloudflare Workers:** Cloudflare D1 (below). No Supabase needed; sign-in is a shared team password.
- **Railway:** Supabase.
  1. Create a Supabase project in the region closest to where you deploy.
  2. SQL Editor → run `supabase/init.sql` once. Re-run it after an update that adds tables (it is idempotent); on Cloudflare D1 the app adds new tables itself on first use.
  3. Authentication → Users → Add user: `team@site-experiments.local`, set a shared password, auto-confirm.
  4. Recommended: Authentication → JWT Keys → enable asymmetric signing keys. Session checks are then local, with no Auth round-trip.

## 2a. Railway
1. New service from the GitHub repo. Build `npm run build`, start `npm start`.
2. Variables: everything in `.env.example`, with `DEPLOY_TARGET=railway` and `APP_URL=https://<your-app>.up.railway.app`.
3. Put the service in the same region as Supabase.

## 2b. Cloudflare Workers (D1)
Needs the **Workers Paid** plan: the bundle is ~4.6 MB gzipped (free plan limit 3 MB), and it uses Queues.

1. Database and queue: nothing to do. With no `database_id` in `wrangler.jsonc`, the first `wrangler deploy` creates the D1 database `site-experiments` and the queue `site-experiments-steps`, and the app applies the schema (`migrations/`) itself the first time it uses the database.
2. When you change the schema: add a new idempotent file to `migrations/`, run `npm run gen:d1-schema`, and (optionally, for Wrangler's own migration history) `npx wrangler d1 migrations apply site-experiments --remote`.
3. Secrets (`npx wrangler secret put NAME`, or Worker → Settings → Variables and Secrets):
   - `APP_PASSWORD`: the shared team password for signing in
   - `SESSION_SECRET`: signs the sign-in cookie (`openssl rand -hex 32`)
   - `WORKFLOW_SECRET`, `WORKFLOW_API_TOKEN` (`openssl rand -hex 32` each)
   - `OPENROUTER_API_KEY` (`GROQ_API_KEY` is optional: Groq direct, tried first)
   - `AI_GATEWAY_API_KEY` for Jev, or set the var `JEV_MODE` to `mock`
   - `EXA_API_KEY` (optional)
4. In `wrangler.jsonc` `vars`: set `APP_URL` to the Worker's URL.
5. Deploy: `npm run cf:deploy`.
   With **Workers Builds** (Cloudflare building from GitHub), the defaults work: `npm run build` builds the
   Worker bundle with OpenNext when `WORKERS_CI=1` (set by Workers Builds; see `scripts/build.mjs`), then
   `npx wrangler deploy` deploys it.
6. Turn on **Smart Placement** (Worker → Settings → Placement).

To use Supabase on Workers instead of D1, put `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `.env` before building and set `SUPABASE_SERVICE_ROLE_KEY`; the app then uses Supabase and Supabase Auth.

Notes:
- D1 stores at most 2 MB per value. Screenshots larger than that are kept out of the database (the experiment page then shows no thumbnail).
- Next 16 runs `proxy.ts` on the Node.js runtime. OpenNext's Cloudflare support for that is marked experimental.
- `queue()` and `scheduled()` live in `worker/custom-worker.ts`, which wraps the OpenNext handler.
- Local Worker run: put the secrets in `.dev.vars`, run `npx wrangler d1 migrations apply site-experiments --local`, then `npm run cf:preview`.

## 3. After deploying
```bash
APP_URL=https://… WORKFLOW_API_TOKEN=… npm run improve -- --url https://example.com
BASE_URL=https://… E2E_PASSWORD=… npm run e2e
```
