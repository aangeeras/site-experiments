import { DEFAULT_GROQ_MODEL, DEFAULT_MODEL, DEFAULT_VISION_MODEL } from "@/lib/env";
import { backend } from "@/lib/backend";

export const dynamic = "force-dynamic";

// Shown instead of the app when required configuration is missing. Reports
// only whether each variable is set, never its value.
type Var = { name: string; required: boolean; why: string };
const SUPABASE_VARS: Var[] = [
  { name: "NEXT_PUBLIC_SUPABASE_URL", required: true, why: "Supabase project URL (Project Settings → API)" },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", required: true, why: "Supabase anon key" },
  { name: "SUPABASE_SERVICE_ROLE_KEY", required: true, why: "Server-side writes and the approval guards" },
];
const D1_VARS: Var[] = [
  { name: "APP_PASSWORD", required: true, why: "The shared team password for signing in" },
  { name: "SESSION_SECRET", required: true, why: "Signs the sign-in cookie. Generate: openssl rand -hex 32" },
];
const COMMON_VARS: Var[] = [
  { name: "GROQ_API_KEY", required: false, why: `Call Groq directly (${DEFAULT_GROQ_MODEL}) before OpenRouter.` },
  { name: "OPENROUTER_API_KEY", required: false, why: `Text (${DEFAULT_MODEL} on Groq/Cerebras via OpenRouter) and screenshots (${DEFAULT_VISION_MODEL}). Needed unless GROQ_API_KEY is set.` },
  { name: "WORKFLOW_SECRET", required: true, why: "Internal job endpoints. Generate: openssl rand -hex 32" },
  { name: "WORKFLOW_API_TOKEN", required: false, why: "Only for the npm run improve CLI" },
  { name: "AI_GATEWAY_API_KEY", required: false, why: "Jev audits of claims and findings. Without it, those decisions go to a human (or set JEV_MODE=mock)" },
  { name: "EXA_API_KEY", required: false, why: "Optional comparable-product evidence" },
];

export default function SetupPage() {
  const d1 = backend() === "d1";
  const VARS = [...(d1 ? D1_VARS : SUPABASE_VARS), ...COMMON_VARS];
  const llmMissing = !process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY;
  const ready = !llmMissing && VARS.every((v) => !v.required || !!process.env[v.name]);
  return (
    <div className="mx-auto max-w-2xl px-4 py-12 space-y-6">
      <div className="space-y-2">
        <h1 className="text-3xl">{ready ? "All set" : "Setup needed"}</h1>
        <p className="text-sm text-muted-foreground">
          {ready ? (
            <>
              Everything required is configured.{" "}
              <a href="/login" className="font-medium text-foreground underline underline-offset-4">
                Sign in
              </a>
              . Optional keys (⚪️) can be added any time.
            </>
          ) : d1 ? (
            <>
              Add the secrets marked ❌ on the Worker (Worker → Settings → Variables and Secrets, type Secret, or{" "}
              <code>npx wrangler secret put NAME</code>), then reload. Choose type <b>Secret</b>, not Text: secrets stay
              hidden and always survive deploys. The database sets itself up on first use.
            </>
          ) : (
            <>
              Copy <code>.env.example</code> to <code>.env.local</code>, fill in the values below, run{" "}
              <code>supabase/init.sql</code> on your Supabase project, then restart <code>npm run dev</code>.
            </>
          )}
        </p>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {VARS.map((v) => {
            const set = !!process.env[v.name];
            return (
              <tr key={v.name} className="border-t border-border align-top">
                <td className="py-2 pr-3">{set ? "✅" : v.required || (llmMissing && v.name === "OPENROUTER_API_KEY") ? "❌" : "⚪️"}</td>
                <td className="py-2 pr-3 font-mono text-xs">{v.name}</td>
                <td className="py-2 text-muted-foreground">
                  {v.required ? "" : "(optional) "}
                  {v.why}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
