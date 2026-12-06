import "server-only";
import OpenAI from "openai";
import { z } from "zod";
import { env } from "@/lib/env";

// Every runtime model call goes through jsonCall(). Providers are tried in
// order; both are OpenAI-compatible, so one SDK covers them:
//   text:   Groq direct (if GROQ_API_KEY) → OpenRouter (default gpt-oss-120b,
//           routed to Groq/Cerebras for speed, then the fallback models)
//   images: OpenRouter (free Gemma 4 with vision) → Groq (GROQ_VISION_MODEL)
// A provider that is rate-limited, overloaded or erroring hands the call to
// the next one instead of failing the step.

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

type Provider = "groq" | "openrouter";
type Route = { provider: Provider; model: string; extra: Record<string, unknown> };

const clients: Partial<Record<Provider, OpenAI>> = {};

/** Providers switched off for this process after an account-level error
 *  (bad key, blocked account, unpaid bill): retrying them on every call only
 *  adds latency. Cleared by restarting the server. */
const disabled = new Map<Provider, string>();
export function disabledProviders(): Record<string, string> {
  return Object.fromEntries(disabled);
}
function isAccountError(e: unknown): boolean {
  const s = status(e);
  const code = String((e as { code?: string; error?: { code?: string } }).code ?? (e as { error?: { code?: string } }).error?.code ?? "");
  const msg = e instanceof Error ? e.message : String(e);
  return (
    s === 401 ||
    s === 403 ||
    /organization_(delinquent|restricted)|invalid_api_key|account_deactivated|insufficient_quota/.test(code) ||
    /overdue payment|organization has been restricted|invalid api key/i.test(msg)
  );
}
function client(p: Provider): OpenAI {
  if (!clients[p]) {
    clients[p] =
      p === "groq"
        ? new OpenAI({ apiKey: env.groqKey!, baseURL: GROQ_BASE_URL })
        : new OpenAI({ apiKey: env.openrouterKey!, baseURL: OPENROUTER_BASE_URL, defaultHeaders: { "X-Title": "site-experiments" } });
  }
  return clients[p]!;
}

export function routes(vision: boolean, effort?: "low" | "medium" | "high"): Route[] {
  const reasoning = effort ?? env.groqReasoningEffort;
  const groq: Route | null = env.groqKey
    ? {
        provider: "groq",
        model: vision ? env.groqVisionModel : env.groqModel,
        // gpt-oss models reason before answering; "low" keeps calls fast.
        extra: !vision && env.groqModel.startsWith("openai/gpt-oss") ? { reasoning_effort: reasoning } : {},
      }
    : null;
  const orModel = vision ? env.openrouterVisionModel : env.openrouterModel;
  const fallbacks = env.openrouterFallbacks.filter((m) => m !== orModel);
  const extra: Record<string, unknown> = fallbacks.length ? { models: [orModel, ...fallbacks] } : {};
  if (!vision && orModel.startsWith("openai/gpt-oss")) {
    // Same "low" reasoning as on Groq, and the fastest providers first. With
    // allow_fallbacks, OpenRouter uses other providers if these are down.
    extra.reasoning = { effort: reasoning };
    if (env.openrouterProviders.length) extra.provider = { order: env.openrouterProviders, allow_fallbacks: true };
  }
  const openrouter: Route | null = env.openrouterKey ? { provider: "openrouter", model: orModel, extra } : null;
  const order = vision ? [openrouter, groq] : [groq, openrouter];
  const out = order.filter((r): r is Route => r !== null && !disabled.has(r.provider));
  if (!out.length) throw new Error("No LLM provider configured: set GROQ_API_KEY and/or OPENROUTER_API_KEY");
  return out;
}

export type LlmUsage = { model: string; prompt?: number; completion?: number; ms: number };

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

/** Pulls the first JSON object out of a model reply (tolerates code fences). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Model reply contained no JSON object");
  const raw = body.slice(start, end + 1);
  try {
    return JSON.parse(raw);
  } catch (e) {
    // Small open models make small JSON slips; repair the common ones.
    const repaired = raw
      .replace(/,\s*([}\]])/g, "$1") // trailing commas
      .replace(/[“”]/g, '"') // smart quotes used as delimiters
      .replace(/}\s*{/g, "},{") // missing comma between objects
      .replace(/"\s*\n\s*"/g, '",\n"'); // missing comma between string items
    try {
      return JSON.parse(repaired);
    } catch {
      throw e;
    }
  }
}

const status = (e: unknown) => (e as { status?: number }).status;

// ---- Token budgets -------------------------------------------------------
// Groq's free tier allows few tokens per minute (8K for gpt-oss-120b on the
// key tested). Waiting for the minute to reset made the teardown slower than
// OpenRouter, so instead we read Groq's rate-limit headers, reserve an
// estimate for calls in flight, and send a call to Groq only if it fits now.
// Otherwise it goes straight to the next provider.

type Budget = { limit: number | null; remaining: number | null; resetAt: number; reserved: number };
const budgets: Partial<Record<Provider, Budget>> = {};

/** "2.347s", "1m26.4s", "120ms" → milliseconds */
export function parseDuration(v: string | null | undefined): number {
  if (!v) return 0;
  let ms = 0;
  for (const [, n, unit] of v.matchAll(/([\d.]+)(ms|h|m|s)/g)) {
    const x = Number(n);
    ms += unit === "ms" ? x : unit === "s" ? x * 1000 : unit === "m" ? x * 60_000 : x * 3_600_000;
  }
  return ms;
}

function recordBudget(p: Provider, h: Headers | Record<string, string> | undefined) {
  if (!h) return;
  const get = (k: string) => (h instanceof Headers ? h.get(k) : (h as Record<string, string>)[k]) ?? null;
  const limit = Number(get("x-ratelimit-limit-tokens"));
  const remaining = Number(get("x-ratelimit-remaining-tokens"));
  if (!Number.isFinite(limit) || get("x-ratelimit-limit-tokens") === null) return;
  const b = (budgets[p] ??= { limit: null, remaining: null, resetAt: 0, reserved: 0 });
  b.limit = limit;
  b.remaining = Number.isFinite(remaining) ? remaining : b.remaining;
  b.resetAt = Date.now() + parseDuration(get("x-ratelimit-reset-tokens"));
}

/** Rough token estimate: prompt chars / 3.5 plus the expected answer. */
function estimateTokens(messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[], maxTokens: number): number {
  const chars = messages.reduce((a, m) => a + (typeof m.content === "string" ? m.content.length : JSON.stringify(m.content ?? "").length), 0);
  return Math.ceil(chars / 3.5) + Math.min(maxTokens, 2500);
}

/** Can this provider take a call of `est` tokens right now without waiting? */
export function fitsNow(p: Provider, est: number): boolean {
  const b = budgets[p];
  if (!b || b.limit === null) return true; // unknown yet: try it and learn from the headers
  if (est > b.limit) return false; // can never fit (Groq would answer 413)
  const available = Date.now() >= b.resetAt ? b.limit : (b.remaining ?? b.limit);
  return est <= available - b.reserved;
}

/** One request on one route. Records rate-limit headers; on a 429 it waits
 *  only if the wait is short, otherwise throws so the caller can fall back. */
async function createOnRoute(
  r: Route,
  body: Omit<OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming, "model">,
  est: number,
  hasFallback: boolean
): Promise<OpenAI.Chat.Completions.ChatCompletion> {
  const maxWaits = hasFallback ? 1 : 3;
  const b = budgets[r.provider];
  if (b) b.reserved += est;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const { data, response } = await client(r.provider)
          .chat.completions.create({ ...body, model: r.model, ...r.extra } as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming)
          .withResponse();
        recordBudget(r.provider, response.headers);
        return data;
      } catch (e) {
        recordBudget(r.provider, (e as { headers?: Headers }).headers);
        if (status(e) !== 429 || attempt >= maxWaits) throw e;
        const ra = Number((e as { headers?: Headers }).headers?.get?.("retry-after"));
        const waitMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 6000 * (attempt + 1);
        if (hasFallback && waitMs > 4000) throw e; // faster to use the other provider
        await new Promise((res) => setTimeout(res, Math.min(waitMs, 20_000)));
      }
    }
  } finally {
    const bb = budgets[r.provider];
    if (bb) bb.reserved = Math.max(0, bb.reserved - est);
  }
}

/**
 * Ask a model for JSON matching `schema`. Validates with Zod; on a schema
 * failure, retries with the validation error appended so the model can
 * correct itself. Uses JSON mode where the provider supports it.
 */
export async function jsonCall<S extends z.ZodTypeAny>(opts: {
  schema: S;
  system: string;
  user: string;
  images?: string[]; // data: or https: URLs (needs a vision-capable model)
  temperature?: number;
  maxTokens?: number;
  /** gpt-oss reasoning for this call only; defaults to REASONING_EFFORT ("low"). */
  reasoningEffort?: "low" | "medium" | "high";
}): Promise<{ data: z.infer<S>; usage: LlmUsage }> {
  const plan = routes(!!opts.images?.length, opts.reasoningEffort);
  const content: Part[] = [{ type: "text", text: opts.user }];
  for (const url of opts.images ?? []) content.push({ type: "image_url", image_url: { url } });
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: `${opts.system}\n\nRespond with a single JSON object only. No prose outside the JSON.` },
    { role: "user", content: content as OpenAI.Chat.Completions.ChatCompletionContentPart[] },
  ];

  let lastErr = "";
  let routeIdx = 0;
  const jsonMode: Record<Provider, boolean> = { groq: true, openrouter: true };
  const ATTEMPTS = 3;
  const maxTokens = opts.maxTokens ?? 8000;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const est = estimateTokens(messages, maxTokens);
    // Skip a provider whose token budget can't take this call right now.
    while (routeIdx < plan.length - 1 && !fitsNow(plan[routeIdx].provider, est)) routeIdx++;
    const r = plan[routeIdx];
    const t0 = Date.now();
    let res: OpenAI.Chat.Completions.ChatCompletion;
    try {
      res = await createOnRoute(
        r,
        {
          messages,
          temperature: opts.temperature ?? 0.2,
          max_tokens: maxTokens,
          ...(jsonMode[r.provider] ? { response_format: { type: "json_object" as const } } : {}),
        },
        est,
        routeIdx < plan.length - 1
      );
    } catch (e) {
      const s = status(e);
      const msg = e instanceof Error ? e.message : String(e);
      if (isAccountError(e) && plan.length > 1) {
        disabled.set(r.provider, msg.slice(0, 200));
        console.warn(`[llm] ${r.provider} switched off for this server process: ${msg.slice(0, 200)}`);
        plan.splice(routeIdx, 1);
        if (routeIdx >= plan.length) routeIdx = plan.length - 1;
        attempt--;
        continue;
      }
      // Groq rejects JSON mode when the model's reply fails its own JSON check;
      // retry once without it rather than switching provider.
      if (jsonMode[r.provider] && s === 400 && /json/i.test(msg)) {
        jsonMode[r.provider] = false;
        attempt--;
        continue;
      }
      // Rate-limited, too large, overloaded, or down: hand over to the next provider.
      if (routeIdx < plan.length - 1 && (s === undefined || s === 413 || s === 429 || s === 404 || s >= 500 || s === 400)) {
        lastErr = `${r.provider} ${s ?? "network"}: ${msg.slice(0, 200)}`;
        routeIdx++;
        attempt--;
        continue;
      }
      throw e;
    }
    const usage: LlmUsage = {
      model: `${r.provider}:${res.model ?? r.model}`,
      prompt: res.usage?.prompt_tokens,
      completion: res.usage?.completion_tokens,
      ms: Date.now() - t0,
    };
    const text = res.choices[0]?.message?.content ?? "";
    if (!text.trim()) {
      lastErr = `empty reply from ${r.provider} (finish_reason ${res.choices[0]?.finish_reason ?? "?"})`;
      continue;
    }
    try {
      const parsed = opts.schema.safeParse(extractJson(text));
      if (parsed.success) return { data: parsed.data, usage };
      lastErr = parsed.error.message;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    messages.push({ role: "assistant", content: text });
    messages.push({
      role: "user",
      content: `Your JSON did not match the required schema: ${lastErr.slice(0, 1500)}\nReturn the corrected JSON object only.`,
    });
  }
  throw new Error(`Model reply did not match the expected format after ${ATTEMPTS} tries: ${lastErr.slice(0, 500)}`);
}
