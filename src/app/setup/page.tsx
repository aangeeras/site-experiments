import { DEFAULT_GROQ_MODEL, DEFAULT_MODEL } from "@/lib/env";

export const dynamic = "force-dynamic";

// Shown instead of the app when required configuration is missing. Reports
// only whether each variable is set, never its value.
const VARS: Array<{ name: string; required: boolean; why: string }> = [
  { name: "NEXT_PUBLIC_SUPABASE_URL", required: true, why: "Supabase project URL (Project Settings → API)" },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", required: true, why: "Supabase anon key" },
  { name: "SUPABASE_SERVICE_ROLE_KEY", required: true, why: "Server-side writes and the approval guards" },
  { name: "GROQ_API_KEY", required: false, why: `Main text model, fast (${DEFAULT_GROQ_MODEL}). Set this or OPENROUTER_API_KEY.` },
  { name: "OPENROUTER_API_KEY", required: false, why: `Backup text model and screenshots (${DEFAULT_MODEL}, free). Set this or GROQ_API_KEY.` },
  { name: "WORKFLOW_SECRET", required: true, why: "Internal job endpoints. Generate: openssl rand -hex 32" },
  { name: "WORKFLOW_API_TOKEN", required: false, why: "Only for the npm run improve CLI" },
  { name: "AI_GATEWAY_API_KEY", required: false, why: "Jev audits (or set JEV_MODE=mock)" },
  { name: "EXA_API_KEY", required: false, why: "Optional comparable-product evidence" },
];

export default function SetupPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12 space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Setup needed</h1>
        <p className="text-sm text-muted-foreground">
          Copy <code>.env.example</code> to <code>.env.local</code>, fill in the values below, run{" "}
          <code>supabase/init.sql</code> on your Supabase project, then restart <code>npm run dev</code>.
        </p>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {VARS.map((v) => {
            const set = !!process.env[v.name];
            const llmMissing = !process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY;
            return (
              <tr key={v.name} className="border-t border-border align-top">
                <td className="py-2 pr-3">{set ? "✅" : v.required || (llmMissing && v.name.endsWith("_API_KEY") && /GROQ|OPENROUTER/.test(v.name)) ? "❌" : "⚪️"}</td>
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
