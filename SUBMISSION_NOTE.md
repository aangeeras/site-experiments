# Website improvement agent for sarvam.ai: submission note

A deployed app that runs one page through a messaging teardown, a rebuild, a claims check, a human approval and a sandbox A/B test, then reports what the data does and doesn't show. One command starts it: `npm run improve -- --url <page>`.

## 1. Architecture

```mermaid
flowchart TD
  IN["Input: link, screenshot, .html or .txt<br/>+ optional brief (company context, audience, goal,<br/>competitors, traffic source, messaging data)"]
  CAP["Capture: fetch + cheerio, or vision model for screenshots<br/>→ page split into content blocks + baseline snapshot (sha256)"]
  Q["You choose: ICP and the CTA that counts as a conversion"]
  TD["Teardown (LLM): 3 passes<br/>messaging flow · page architecture · 30-check scorecard"]
  RB["Rebuild (LLM): version B (all industries, tested)<br/>version C (one industry, preview only)"]
  VAR["Variant: model proposes block edits only;<br/>code applies them. The model never writes HTML."]
  VER["Verify: claims check (rules → LLM → Jev)<br/>functional check of both arms · projection"]
  AP{"Human approval<br/>bound to content hash"}
  AB["Sandbox A/B at /x/id<br/>stable cookie + hash assignment<br/>exposure on load, conversion on CTA click"]
  FD["Findings: stats in code, narrative by LLM, audited by Jev"]
  RO{"Second approval<br/>for rollout"}

  IN --> CAP --> Q --> TD --> RB --> VAR --> VER --> AP
  AP -- approve --> AB --> FD --> RO
  AP -- reject --> X["Stays inactive; /x serves the baseline"]
  AP -- revise --> VAR
```

| Layer | What runs it |
|---|---|
| App and hosting | Next.js on **Cloudflare Workers** (OpenNext). Railway + Supabase is a supported second target from the same code. |
| State | **Cloudflare D1**: experiments, snapshots, revisions, approvals, assignments, events, decision audits |
| Workflow | One **Cloudflare Queue** message per step, a database lease per experiment, a cron sweeper every 2 min that restarts stalled steps |
| Models | **OpenRouter**, one key. Text: `gpt-oss-120b` routed to Groq/Cerebras. Screenshots: Gemma 4 (vision). A fallback chain if a provider is down. Every call is schema-validated and retried once with the validation error. |
| Decision audit | **Jev** through the **Vercel AI Gateway** Decisions API |
| Access | Team sign-in. The CLI token can start and read runs but **cannot approve**. |

Models run at seven points: screenshot transcription, teardown, rebuild, variant writing, claims judge, projection re-scoring, findings narrative. Jev audits two of them. The core path costs about 2 cents per experiment, and the teardown adds a few calls per page.

Approval is enforced by the database, not the UI. An experiment activates only if an approval row matches the current revision's hash: baseline, edits and decision rule together. Any revision gets a new hash and needs fresh approval. The decision rule is inside the hash, so it can't move after sign-off.

## 2. The method: a messaging revamp process encoded as a system prompt

The agent doesn't get a generic "analyse this page" prompt. It runs the process a messaging strategist follows, as a 35 KB system prompt plus code that enforces its rules.

**Backbone: Motivation → Value → Anxiety.** Motivation covers why buyers came: desired outcomes, pains and purchase triggers. Value covers why this product beats the alternatives. Anxiety covers what stops them acting. The page is judged as a story in that order, against an 8-slot ideal architecture: hero, motivation, value, skepticism, climax, FAQ, final CTA.

**Teardown, three passes:**
- **A. Messaging flow:** what the page says vs. what the buyer needs, for each sub-type. The gaps are the main finding.
- **B. Architecture:** each slot marked present, partial or missing, with ordering problems.
- **C. Scorecard:** 30 checks across 7 conversion requirements (Orient → Motivation → Unique value → Credibility → Objections → Offer → Form). Each check is tagged to a pillar and scored 0/1/2/N/A. The model scores, and **code computes the totals**, so the arithmetic is always right.

**Rebuild:** six steps.
1. Pick the reader and the dominant messages from research counts, not intuition.
2. Borrow the buyers' own words.
3. Rewrite in second person ("you").
4. Add proof per claim.
5. Edit every section with a written editing method.
6. Check the whole page as the buyer.

Headlines follow a 7-step UVP method and are scored out of 50. The CTA decision, whether "Build an agent" or "Talk to sales" leads and where each button sits, comes from the analysis.

**Claims discipline:** every claim is *supported* (use it), *pending* (flagged `[NEEDS PROOF]` and never shipped unconfirmed) or *forbidden* (invented figures or customers). Edits that fail the hard rules are dropped, and that block keeps its current text.

**Two research inputs, built for this:**

| Source | Size | Job in the prompt |
|---|---|---|
| Voice of customer (India) | 119 verbatim quotes · 63 named Indian companies · 7 verticals → 12 cross-vertical needs | Decides **what the page must address**, in the buyer's words |
| Feature positioning / UVP study | 13 Sarvam features scored by severity + frequency · 16 competitor pages · 8 scored headline candidates | Decides **what the page leads with**: unique features in the hero, table stakes lower down |

## 3. Jev decision

| Decision | Decided by | Jev's role |
|---|---|---|
| **D1: Does the variant keep only supported claims?** | Rules veto (new numbers, certifications, rankings, names, a dropped "up to") → LLM judges paraphrases | Audits the LLM. **Yes** needs rules pass + LLM yes + Jev ≥ 0.8. Anything else goes to a human, flagged on the approval screen. |
| **D2: Is the experiment ready to go live?** | Code only: hash match + functional check + human approval | **None, on purpose.** A probability here only adds risk. |
| **D3: Does the findings write-up claim no more than the stats show?** | The pre-registered statistical rule decides the verdict, and the LLM writes the narrative | Audits the narrative. ≥ 0.8 passes, ≤ 0.2 fails, anything between goes to a human. |

If Jev errors or has no key, it returns p = 0.5. That routes the decision to a person, so a failure never quietly passes or fails something. Every decision is stored in `decision_audits` with each layer's verdict.

**Eval** (`npm run eval:jev`): 7 labelled D1 cases on a fixed test page (3 should pass, 4 should be blocked). They include:
- the **failure case**: "up to 3x" silently becomes "3x", which a model tends to miss and the hedge rule catches
- a **rules false positive**: "Book a 20-minute demo"
- an ambiguous reframe where a human review counts as correct

Each outcome is scored per layer as correct, safe escalation, wrong block or **wrong approve** (the dangerous one).

**Unverified until it runs with live keys:** Jev's calibration on marketing copy (0.8 / 0.2 are starting thresholds), whether the Gateway endpoint behaves as documented (Vercel's docs disagree), latency and cost per decision, and anything 7 cases can't show. `JEV_MODE=mock` gives a labelled mock.

## 4. Real vs. simulated

| | Status |
|---|---|
| Deployed app, D1, queue, sign-in, approvals, content hashes | **Real** |
| Model calls (teardown, rebuild, variant, claims judge, findings) | **Real**, live at runtime |
| Visitor assignment, exposures, conversions at `/x/<id>` | **Real** mechanism. Real traffic only arrives if visitors are sent to that URL. |
| Clear-win and inconclusive scenarios | **Synthetic**: seeded, stored with `source='synthetic'`, analysed separately, labelled in every report |
| Projected lift | **Projection, not evidence**: a fixed heuristic over model re-scores |
| Jev in mock mode | **Mock**, labelled `mode: "mock"` everywhere it appears |
| Stats (Beta-Binomial P(B>A), Newcombe 95% CI) | **Real** code, unit-tested against published values |

## 5. Limitations and assumptions

**The constraint was context, not capability.** This was a 2-day build with no brief beyond the assignment:
- no target page was specified
- no defined ICP or awareness level
- no answer on the motion: most CTAs send visitors into the product to build an agent (product-led, developer), but the buyer in the research is a business owner (sales-led)

We had to assume an answer to each. **Assumed:** the lead-qualification page; a business buyer in any industry for version B and one vertical for version C; comparison-shopper awareness; a conversion is a click on either "Build an agent" or "Talk to sales". None of these is hard-coded. Each is an input (ICP, conversion action, company context, audience override, traffic source, messaging data, competitors), and the output states which assumptions it used. With real context, the same pipeline gives a different and sharper page.

**Why a standalone app rather than a Claude skill or a shared artifact.** A website revamp is a project of its own, not a single answer. It needs:
- state that persists across runs and revisions
- approvals tied to the exact content
- real visitor assignment and event logging
- a step queue that survives failures
- team sign-in
- an audit trail for every automated decision

A chat output provides none of these.

**Technical limits:**
- Link capture is server-side HTML, so JS-only pages come back thin. Upload a screenshot or the saved HTML instead.
- Screenshots become a reconstructed page, so the test measures copy and hierarchy, not visual design.
- The sandbox is not the live site. Rollout updates the sandbox, and shipping to sarvam.ai is a separate step.
- The voice-of-customer research and positioning study are third-party and public-source. No Sarvam interviews or internal data were used.
- Jev's eval runs on a 7-case test page, not Sarvam copy.
- URL fetching blocks private hosts by name/IP. DNS-rebinding protection is not implemented.
