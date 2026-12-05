# Deploying

The same code deploys to **Railway** (a long-running Node server) or **Cloudflare Workers** (via OpenNext). `DEPLOY_TARGET` picks how workflow steps run. Nothing else changes.

| | Railway | Cloudflare Workers |
|---|---|---|
| Runs steps | in the server process, one after another | one Queue message per step (`WORKFLOW_QUEUE`) |
| Restarts stalled steps | `instrumentation.ts` timer, every 60s | cron trigger, every 2 min → `/api/jobs/sweep` |
| Lock | `experiments.lease_until` via `claim_step()` (database) | same |
| Build | `next build` / `next start` | `npm run cf:deploy` (OpenNext) |

## 1. Database (both targets)
1. Create a Supabase project in the region closest to where you deploy.
2. SQL Editor → run `supabase/init.sql` once.
3. Authentication → Users → Add user: `team@site-experiments.local`, set a shared password, auto-confirm.
4. Edit the `icps` table: replace the three `placeholder-*` rows with your ICP list.
5. Recommended: Authentication → JWT Keys → enable asymmetric signing keys. Session checks are then local, with no Auth round-trip.

## 2a. Railway
1. New service from the GitHub repo. Build `npm run build`, start `npm start`.
2. Variables: everything in `.env.example`, with `DEPLOY_TARGET=railway` and `APP_URL=https://<your-app>.up.railway.app`.
3. Put the service in the same region as Supabase.

## 2b. Cloudflare Workers
1. `npx wrangler login`
2. `npx wrangler queues create site-experiments-steps`
3. Secrets: `npx wrangler secret put <NAME>` for each of `SUPABASE_SERVICE_ROLE_KEY`, `OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY`, `WORKFLOW_SECRET`, `WORKFLOW_API_TOKEN`, `EXA_API_KEY` (optional).
4. In `wrangler.jsonc` `vars`: set `APP_URL`. `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are inlined at build time, so put them in `.env` (or `.env.production`) before building.
5. `npm run cf:deploy`
6. Turn on **Smart Placement** (Worker → Settings → Placement) so the Worker runs near Supabase.

Notes:
- The bundle is ~4.2 MB gzipped. That's within the Workers **paid** plan limit (10 MB) but over the free plan limit (3 MB).
- Next 16 runs `proxy.ts` on the Node.js runtime. OpenNext's Cloudflare support for that is marked experimental.
- `queue()` and `scheduled()` live in `worker/custom-worker.ts`, which wraps the OpenNext handler.

## 3. After deploying
```bash
APP_URL=https://… WORKFLOW_API_TOKEN=… npm run improve -- --url https://example.com
BASE_URL=https://… E2E_PASSWORD=… npm run e2e
```
