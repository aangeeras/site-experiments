# Website improvement agent for sarvam.ai

An agent that reviews a Sarvam page the way a product marketer would. It tears the page down against buyer research, rewrites it, checks that every claim is still supported, waits for a person to approve, then runs a sandbox A/B test and reports the results.

Built in about 48 hours as an MVP, for one page: Sarvam's lead-qualification use-case page.

- **Live app:** https://site-experiments.aangeen.workers.dev (sign in with the shared team password)
- **Build notes** (architecture, method, Jev, real vs. simulated, assumptions): https://site-experiments.aangeen.workers.dev/note.html, also linked in the app's sidebar

## Why the app has a password

The code and research are public; the password protects what isn't:

- **Cost.** Every run calls the AI models on my API keys and uses my Cloudflare plan. Without a password, anyone who finds the link, including bots, could start runs and run up the bill.
- **Approvals.** Approving a version, and approving the winner, are the human checkpoints the assignment asks for. If anyone could click "Approve", they would stop meaning a person signed off.
- **The sample run.** It stays as it was submitted, without visitors approving, rerunning or changing it.

The public test link for visitors (`/x/<id>`) doesn't need a password, as an A/B test page shouldn't.

## What a run does

1. **Input:** a page as a link, screenshot, HTML or text file.
2. **Who it's for:** the built-in voice-of-customer research (or your own analysis), an industry and buyer group for After v2, and an optional note. The page's main button is found automatically.
3. **Before and after:** two new versions of the page. **After v1** keeps the page's broad goal (all industries) and tightens the copy; it is the version that is A/B tested. **After v2** is rewritten for one industry and buyer group; it is a proposal, not tested.
4. **Teardown:** the current page scored against a 30-check conversion scorecard, with its messaging and structure checks.
5. **Approval:** claims the current page doesn't back are confirmed or kept in safe wording; one approval covers the whole page. Any revision needs a fresh approval.
6. **What we expect:** an estimate from the scorecard, labelled as an estimate.
7. **Simulated test:** after approval, the A/B test runs on pretend visitors three ways (our estimate, a clear win, too close to call), through the same assignment, recording and decision rule as the real test. Then a report to download, and a separate approval for the winner.

The model writes and judges; code applies every edit to the real page, adds up scores, runs the claim rules and computes the statistics.

## How each requirement is met

| Requirement | Where |
|---|---|
| Assess messaging for an audience and action | Teardown and rebuild, grounded in the built-in research (`prompts/voc/`, viewable at `/research`) |
| Variant that keeps supported claims | Edits applied by code (`src/lib/workflow/variant.ts`); claims checked by rules, the model, then Jev (`claims.ts`, `claim-rules.ts`) |
| Baseline, preview/diff, functional check | Baseline snapshot; side-by-side Before / After previews with changes outlined; `functional.ts` checks both versions load and record correctly |
| Approval before activation; revisions need fresh approval | Approval is tied to the version's content hash; reject leaves it inactive |
| Metric and decision rule upfront | A click on either next step (build an agent, talk to sales) counts; After v1 wins if the chance it is better is at least 95% with the planned visitors per version (`stats.ts`). Fixed when approved |
| Sandbox test with stable assignment, recorded exposures and conversions | `/x/<id>`: cookie plus hash assignment, views and clicks recorded (`assign.ts`, `sandbox.ts`) |
| Findings with rates and uncertainty | Conversion rates, 95% ranges and the chance B beats A, computed by code and unit tested |
| Clear and inconclusive outcomes, labelled synthetic | `simulate.ts`: stored as synthetic, reported apart from real visitors |
| Rollout needs approval | "Approve After v1 as the winner" is a separate, recorded approval |

## Run it locally

```bash
npm install
cp .env.example .env.local      # add OPENROUTER_API_KEY (and AI_GATEWAY_API_KEY for Jev, or JEV_MODE=mock)
npm run dev                     # http://localhost:3000, with a local database (no setup needed)
npm test                        # unit and end-to-end workflow tests
npm run eval:jev                # the claims decision on 7 labelled cases (JEV_MODE=mock without a key)
```

## Deploy (Cloudflare)

The app runs on Cloudflare Workers with D1 (database) and Queues (one job per step), on the Workers Paid plan. Each push to `main` is built and deployed by Cloudflare Workers Builds.

1. Connect the repo in Cloudflare Workers Builds. The first deploy creates the D1 database and the queue; the app sets up its own tables.
2. Add the secrets (Worker → Settings → Variables and Secrets): `APP_PASSWORD` (sign-in), `SESSION_SECRET`, `WORKFLOW_SECRET`, `WORKFLOW_API_TOKEN`, `OPENROUTER_API_KEY`, and `AI_GATEWAY_API_KEY` for Jev.
3. Set `APP_URL` in `wrangler.jsonc` to the Worker's URL.

## Limits

- Link capture reads the page's server HTML; pages built entirely in JavaScript come back thin. A screenshot or saved HTML works instead.
- Screenshots are rebuilt as a plain page, so the test measures copy and structure, not visual design.
- The test runs on a sandbox copy of the page; shipping to sarvam.ai is a separate step. Real traffic only arrives if visitors are sent to the test link.
- The research comes from public sources; internal inputs (sales calls, win/loss notes, visitor polls) would sharpen it.
