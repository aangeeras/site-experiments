import { afterEach, describe, expect, it } from "vitest";
import { routes } from "@/lib/llm";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

function setKeys(groq: boolean, openrouter: boolean) {
  if (groq) process.env.GROQ_API_KEY = "test-groq";
  else delete process.env.GROQ_API_KEY;
  if (openrouter) process.env.OPENROUTER_API_KEY = "test-or";
  else delete process.env.OPENROUTER_API_KEY;
}

describe("provider routing", () => {
  it("text: Groq first (gpt-oss-120b, low reasoning), OpenRouter as backup", () => {
    setKeys(true, true);
    const r = routes(false);
    expect(r.map((x) => x.provider)).toEqual(["groq", "openrouter"]);
    expect(r[0]).toMatchObject({ model: "openai/gpt-oss-120b", extra: { reasoning_effort: "low" } });
  });
  it("screenshots: OpenRouter's free vision model first, Groq vision as backup", () => {
    setKeys(true, true);
    const r = routes(true);
    expect(r.map((x) => x.provider)).toEqual(["openrouter", "groq"]);
    expect(r[1].model).toBe("qwen/qwen3.8-27b");
  });
  it("OpenRouter only: gpt-oss-120b on Groq/Cerebras with low reasoning; screenshots on Gemma", () => {
    setKeys(false, true);
    delete process.env.OPENROUTER_MODEL;
    delete process.env.OPENROUTER_VISION_MODEL;
    delete process.env.OPENROUTER_PROVIDERS;
    const [text] = routes(false);
    expect(text).toMatchObject({
      provider: "openrouter",
      model: "openai/gpt-oss-120b",
      extra: { reasoning: { effort: "low" }, provider: { order: ["groq", "cerebras"], allow_fallbacks: true } },
    });
    expect((text.extra.models as string[])[0]).toBe("openai/gpt-oss-120b");
    const [img] = routes(true);
    expect(img.model).toBe("google/gemma-4-31b-it:free");
    expect(img.extra.provider).toBeUndefined();
    expect(img.extra.reasoning).toBeUndefined();
  });
  it("OPENROUTER_PROVIDERS='' leaves provider choice to OpenRouter", () => {
    setKeys(false, true);
    process.env.OPENROUTER_PROVIDERS = "";
    expect(routes(false)[0].extra.provider).toBeUndefined();
  });
  it("works with only one provider configured", () => {
    setKeys(true, false);
    expect(routes(false).map((x) => x.provider)).toEqual(["groq"]);
    setKeys(false, true);
    expect(routes(false).map((x) => x.provider)).toEqual(["openrouter"]);
  });
  it("fails clearly with none", () => {
    setKeys(false, false);
    expect(() => routes(false)).toThrow(/GROQ_API_KEY/);
  });
});

describe("account errors", () => {
  it("switches a provider off after an account-level error and falls back", async () => {
    setKeys(true, true);
    const llm = await import("@/lib/llm");
    const { z } = await import("zod");
    const OpenAI = (await import("openai")).default;
    const calls: string[] = [];
    const orig = OpenAI.Chat.Completions.prototype.create;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (OpenAI.Chat.Completions.prototype as any).create = function (this: any, body: { model: string }) {
      const provider = String(this._client?.baseURL ?? "").includes("groq.com") ? "groq" : "openrouter";
      calls.push(`${provider}:${body.model}`);
      return {
        async withResponse() {
          if (provider === "groq") {
            const err = new Error("400 Organization has been restricted because of overdue payment(s).") as Error & { status: number; code: string };
            err.status = 400;
            err.code = "organization_delinquent";
            throw err;
          }
          return {
            data: { model: body.model, choices: [{ message: { content: '{"ok": true}' }, finish_reason: "stop" }], usage: {} },
            response: { headers: new Headers() },
          };
        },
      };
    };
    try {
      const r1 = await llm.jsonCall({ schema: z.object({ ok: z.boolean() }), system: "s", user: "u" });
      expect(r1.usage.model.startsWith("openrouter:")).toBe(true);
      expect(llm.disabledProviders().groq).toMatch(/overdue payment/);
      const before = calls.length;
      await llm.jsonCall({ schema: z.object({ ok: z.boolean() }), system: "s", user: "u" });
      expect(calls.slice(before).some((c) => c.startsWith("groq:"))).toBe(false); // Groq not retried
    } finally {
      OpenAI.Chat.Completions.prototype.create = orig;
    }
  });
});

describe("token budgets", () => {
  it("parses Groq's reset durations", async () => {
    const { parseDuration } = await import("@/lib/llm");
    expect(parseDuration("2.347s")).toBeCloseTo(2347, 0);
    expect(parseDuration("1m26.4s")).toBeCloseTo(86400, 0);
    expect(parseDuration("120ms")).toBe(120);
  });
});
