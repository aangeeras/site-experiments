# site-experiments

A website improvement agent. You give it a page as a **link, screenshot, HTML file or text file**, and it does the following:
1. Asks **which ICP** the page is for and **which action** counts as a conversion.
2. **Rates** the page for that ICP and suggests improvements.
3. Writes a **variant** that keeps the page's product claims supported.
4. **Waits for human approval.**
5. Runs a **sandbox A/B test** with stable visitor assignment.
6. Shows a **projected improvement**.
7. Publishes **findings** that keep real, synthetic and projected numbers apart.

Rollout needs a second approval.

Built from [Leadiq-C](https://github.com/abxshai/Leadiq-C). It keeps that repo's Supabase auth, UI kit, Zod-validated LLM pattern and Exa tool, and replaces the lead-qualification domain. It deploys to **Railway** (with Supabase) or **Cloudflare Workers** (with Cloudflare D1 and a shared team password); see [DEPLOY.md](DEPLOY.md).

## The flow

```
link | screenshot | .html | .txt
        │  capture: fetch+cheerio / vision model → content blocks + baseline page
        ▼
  needs_input ── you pick ICP (from the icps table) + the CTA that counts as conversion
        ▼
  assess (LLM) ── 0–10 scorecard per dimension, evidence by block id, ranked improvements, hypothesis
        ▼
  generate (LLM) ── block-level edits only; applied by code (cheerio), never model-written HTML
        ▼
  verify ── D1 claims check (rules → LLM → Jev) · functional check of both arms · projection
        ▼
  awaiting_approval ── Approve (hash-bound) | Reject (stays inactive) | Request revision (new hash → fresh approval)
        ▼
  active ── /x/<id>: cookie + hash assignment, exposure on load, conversion on CTA click
        ▼                     + labelled synthetic scenarios (clear / inconclusive)
  completed → findings (code computes stats, LLM narrates, Jev audits) → rollout_pending ── second approval → rolled_out
```

**One command:** `npm run improve -- --url https://example.com` (or `--file shot.png`). It asks the two questions in the terminal, runs to the approval checkpoint, and prints the review link. The CLI token can start and read workflows but **cannot approve**; only a signed-in person can.

**Models at runtime:**
- screenshot transcription (vision)
- the assessment
- variant writing
- the claims judge
- re-scoring for the projection
- the findings narrative
- Jev audits

## Cost

All model calls go through **OpenRouter** (one key):
- Text: `openai/gpt-oss-120b` (open weights), routed to **Groq or Cerebras** for speed with low reasoning effort. About **$0.35 / $0.75 per 1M input/output tokens**.
- Screenshots: `google/gemma-4-31b-it:free` (gpt-oss has no image input).
- Fallbacks if the main model is unavailable: `nvidia/nemotron-3.5-super-vl:free`, then `google/gemma-4-26b-a4b-it` (paid, ~$0.07 / $0.23 per 1M).

One experiment makes about 6 LLM calls (~30k input / ~8k output tokens), so it costs about **$0.017**: roughly 300 experiments per $5. The teardown makes several calls per page, so check real usage after a few runs.

To keep it free instead, set `OPENROUTER_MODEL=google/gemma-4-31b-it:free` and `OPENROUTER_PROVIDERS=` (slower, and rate-limited). A `GROQ_API_KEY` is optional: if set, text calls go to Groq directly first.

Jev costs about $0.04 per million input tokens, so a fraction of a cent per decision.

Every call is schema-validated and retried once with the validation error, and failures surface on the experiment page.

## How each requirement is met

| Requirement | Where |
|---|---|
| Audience + intended action | ICP picker and CTA picker (`/experiments/[id]`, step 2). ICPs live in the `icps` table. |
| Gap, evidence, hypothesis (no analytics) | `src/lib/workflow/assess.ts`: every score cites block ids, and `evidence_note` states that the evidence is page content. Optional Exa search for comparable products. |
| Variant preserves supported claims | Edit-only schema (`generate.ts`) + **D1** (`claims.ts`, `claim-rules.ts`) |
| Baseline, preview/diff, functional check | Baseline snapshot + sha256; side-by-side previews; before/after table; `functional.ts` runs both arms through the real render/assign/record code; `e2e/flow.spec.ts` covers it in a browser |
| Pause before activation; rejected stays inactive; revision needs fresh approval | `activate_experiment()` in `supabase/init.sql` only activates if an approval row matches the **current revision's content hash** (baseline + edits + decision rule). Reject sets `rejected`, and `/x` serves the baseline. Revise creates a new revision with a new hash. |
| Metric + decision rule upfront | `makeDecisionRule()`: conversion rate on the chosen CTA; ship B if P(B>A) ≥ 0.95 with n ≥ n_min per arm (sized for 5% baseline, +30% MDE, 80% power); keep A if P(A>B) ≥ 0.95; else inconclusive. It's part of the approval hash, so it can't change after approval. |
| Stable assignment, recorded exposures/conversions | `armFor()` = FNV-1a(experiment:visitor) mod 2, `xp_vid` cookie, `assignments` + `events` (unique per visitor/type) |
| Conversion rates + uncertainty | `stats.ts`: exact Beta-Binomial P(B>A), Newcombe 95% CI. Unit tests check them against published values. |
| Clear and inconclusive outcomes, labelled | `simulate.ts`: seeded scenarios stored with `source='synthetic'` and the scenario name, analysed separately. Tests assert the expected verdicts. |
| Simulated vs. real | Report rows are labelled REAL / SYNTHETIC. Projection is a separate section labelled "Projection, not evidence". |
| Rollout requires approval | `rollout_experiment()` requires a `rollout` approval bound to hash + arm |

## Where Jev is used

Three yes/no decisions:

1. **D1: Does the variant keep only supported claims?**
   - **Rules** give hard NOs for checkable claims: new numbers, certifications, rankings, or a dropped "up to".
   - The **LLM** judges whether paraphrases keep the meaning.
   - **Jev** audits the LLM with a calibrated P(yes): final yes requires rules pass + LLM yes + Jev ≥ 0.8. Anything uncertain or disagreeing goes to a human (flagged on the approval screen).
2. **D2: Is the experiment ready to activate?** **No model.** It's deterministic (hash match + functional check + human approval), and a probability would only add risk.
3. **D3: Does the findings narrative claim no more than the stats show?**
   - The decision itself is the pre-registered statistical rule (code).
   - **Jev** audits the LLM-written narrative, for example calling an inconclusive result a win.

**Eval:** `npm run eval:jev` runs D1 on 7 labelled cases in [`evals/claims.json`](evals/claims.json). They include:
- a **model failure case**: "up to 3x" quietly becomes "3x"
- a **rules false positive**: "Book a 20-minute demo"

The output table covers every layer, and results go to `/evals`. Outcomes are scored as correct / safe escalation / wrong block / **wrong approve** (the dangerous one).
- `JEV_MODE=mock` gives a clearly labelled mock.
- `--rules-only` runs offline.

**Still unverified until it runs with live keys:**
- Jev's calibration on marketing copy (the 0.8 / 0.2 thresholds are starting points)
- the Gateway endpoint behaviour: Vercel's docs and an older Vercel guide disagree on whether this endpoint supports Jev
- latency and cost per decision
- what 7 cases can and can't show

## Local development
```bash
cp .env.example .env.local   # fill in Supabase, OpenRouter, AI Gateway keys
npm install
npm run dev                  # http://localhost:3000
npm test                     # unit tests (stats, assignment, approval hash, claim rules, variants, scenarios)
npm run eval:jev             # D1 eval (live) · JEV_MODE=mock … · -- --rules-only
npm run e2e                  # browser flow against BASE_URL (needs E2E_PASSWORD)
```

## Limits
- **Link capture is server-side HTML.** Pages that render only with JavaScript come back thin. Upload a screenshot or the saved HTML instead. A headless-browser capture adapter is not included yet.
- **Screenshot inputs become a plain reconstructed page** (labelled as such). The test measures copy and hierarchy, not visual design.
- **The sandbox is not the live site.** Real traffic only arrives if you send visitors to `/x/<id>`. Rollout changes the sandbox; shipping to the production site is a separate step.
- **URL fetching blocks private and loopback hosts by name/IP literal.** DNS-rebinding protection is not implemented.
- **The projection is a fixed, published heuristic over model scores.** It is not evidence and it inherits the scoring model's biases.
