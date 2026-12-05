// Server-side configuration. All keys are server-held env vars (never sent to
// the browser). Read lazily so a missing optional key only fails the feature
// that needs it.

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name}`);
  return v;
}

export const DEFAULT_MODEL = "google/gemma-4-31b-it:free";
export const DEFAULT_FALLBACKS = ["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-26b-a4b-it"];
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_GROQ_VISION_MODEL = "qwen/qwen3.8-27b";

export const env = {
  get deployTarget(): "railway" | "cloudflare" {
    return process.env.DEPLOY_TARGET === "cloudflare" ? "cloudflare" : "railway";
  },
  /** Groq: main text model when set (fast). */
  get groqKey() {
    return process.env.GROQ_API_KEY || null;
  },
  get groqModel() {
    return process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL;
  },
  /** Groq's vision-capable model, used for screenshots only if OpenRouter is unavailable. */
  get groqVisionModel() {
    return process.env.GROQ_VISION_MODEL || DEFAULT_GROQ_VISION_MODEL;
  },
  get groqReasoningEffort(): "low" | "medium" | "high" {
    const v = process.env.GROQ_REASONING_EFFORT;
    return v === "medium" || v === "high" ? v : "low";
  },
  /** OpenRouter: backup for text, primary for screenshots (free vision model). */
  get openrouterKey() {
    return process.env.OPENROUTER_API_KEY || null;
  },
  /** Short label for the UI: which model answers text calls first. */
  get primaryModelLabel() {
    return process.env.GROQ_API_KEY ? `Groq · ${this.groqModel}` : `OpenRouter · ${this.openrouterModel}`;
  },
  /** Default: free, open-weight Gemma 4 31B (text + image input). */
  get openrouterModel() {
    return process.env.OPENROUTER_MODEL || DEFAULT_MODEL;
  },
  /** Model for screenshot transcription; must accept image input. */
  get openrouterVisionModel() {
    return process.env.OPENROUTER_VISION_MODEL || this.openrouterModel;
  },
  /** Tried in order when the primary is rate-limited or down (OpenRouter
   *  `models` fallback). Free open-weight first, then a cheap paid one that
   *  only bills if the account has credits. */
  get openrouterFallbacks(): string[] {
    const raw = process.env.OPENROUTER_FALLBACK_MODELS ?? DEFAULT_FALLBACKS.join(",");
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  },
  get exaKey() {
    return process.env.EXA_API_KEY || null;
  },
  get jevMode(): "live" | "mock" {
    return process.env.JEV_MODE === "mock" ? "mock" : "live";
  },
  get aiGatewayKey() {
    return process.env.AI_GATEWAY_API_KEY || null;
  },
  get workflowSecret() {
    return req("WORKFLOW_SECRET");
  },
  get appUrl() {
    return (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
  },
};
