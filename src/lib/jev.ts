// Jev (TypeSafe's yes/no decision model) via Vercel AI Gateway's Decisions API.
// Plain fetch, so it runs on Node and Cloudflare Workers with no SDK.
//
// Live:  POST https://ai-gateway.vercel.sh/v1/decisions
//        { model: "typesafe-ai/jev", input, questions: [{ type: "predicate", name, instructions }] }
//        → answers[i].probability (0..1, rounded to 2 dp)
// Mock:  deterministic stand-in, ALWAYS labelled mode:"mock" so it can never be
//        mistaken for a real Jev answer in audits or reports.

export const JEV_URL = "https://ai-gateway.vercel.sh/v1/decisions";
export const JEV_MODEL = "typesafe-ai/jev";

export type JevResult = {
  mode: "live" | "mock";
  p_yes: number;
  name: string;
  generation_id?: string;
  cost?: unknown;
  usage?: unknown;
  ms: number;
  error?: string;
};

export type JevConfig = { mode: "live" | "mock"; apiKey: string | null };

export function jevConfigFromEnv(): JevConfig {
  return {
    mode: process.env.JEV_MODE === "mock" ? "mock" : "live",
    apiKey: process.env.AI_GATEWAY_API_KEY || null,
  };
}

/**
 * Ask Jev one yes/no question about `input`. On a live error the result
 * carries `error` and p_yes = 0.5 (maximally uncertain), which routes the
 * decision to a human instead of silently passing or failing it.
 */
export async function jevDecide(
  question: { name: string; instructions: string },
  input: string,
  cfg: JevConfig = jevConfigFromEnv(),
  mockAnswer?: number
): Promise<JevResult> {
  const t0 = Date.now();
  if (cfg.mode === "mock") {
    return { mode: "mock", p_yes: mockAnswer ?? 0.5, name: question.name, ms: 0 };
  }
  if (!cfg.apiKey) {
    return {
      mode: "live",
      p_yes: 0.5,
      name: question.name,
      ms: 0,
      error: "AI_GATEWAY_API_KEY is not set (set JEV_MODE=mock to use the labelled mock)",
    };
  }
  try {
    const res = await fetch(JEV_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: JEV_MODEL,
        input: input.slice(0, 100_000),
        questions: [{ type: "predicate", name: question.name, instructions: question.instructions }],
        providerOptions: { gateway: { zeroDataRetention: true } },
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      return {
        mode: "live",
        p_yes: 0.5,
        name: question.name,
        ms: Date.now() - t0,
        error: `Jev HTTP ${res.status}: ${text.slice(0, 300)}`,
      };
    }
    const body = JSON.parse(text) as {
      answers?: Array<{ name?: string; probability?: number }>;
      usage?: unknown;
      provider_metadata?: { gateway?: { generationId?: string; cost?: unknown } };
    };
    const ans = body.answers?.find((a) => a.name === question.name) ?? body.answers?.[0];
    if (typeof ans?.probability !== "number") {
      return {
        mode: "live",
        p_yes: 0.5,
        name: question.name,
        ms: Date.now() - t0,
        error: `Unexpected Jev response: ${text.slice(0, 300)}`,
      };
    }
    return {
      mode: "live",
      p_yes: ans.probability,
      name: question.name,
      generation_id: body.provider_metadata?.gateway?.generationId,
      cost: body.provider_metadata?.gateway?.cost,
      usage: body.usage,
      ms: Date.now() - t0,
    };
  } catch (e) {
    return {
      mode: "live",
      p_yes: 0.5,
      name: question.name,
      ms: Date.now() - t0,
      error: `Jev request failed: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
