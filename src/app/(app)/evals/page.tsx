import { PageHeader } from "@/components/page-header";
import { createServerSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function EvalsPage() {
  const supabase = await createServerSupabase();
  const { data: rows } = await supabase
    .from("decision_audits")
    .select("run_label, created_at, input, rules, llm, jev, final, expected")
    .not("run_label", "is", null)
    .order("created_at", { ascending: false })
    .limit(300);

  const runs = new Map<string, any[]>();
  for (const r of rows ?? []) {
    if (!runs.has(r.run_label)) runs.set(r.run_label, []);
    runs.get(r.run_label)!.push(r);
  }

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Decision evals"
        description="D1 (does the variant keep only supported claims?) evaluated against labelled cases, layer by layer. Run with: npm run eval:jev"
      />
      <div className="mb-6 rounded-lg border border-border p-4 text-sm space-y-2">
        <p>
          <b>Where each layer fits.</b> Rules give hard, explainable NOs for checkable claims (numbers, certifications, rankings, dropped
          qualifiers) but can&apos;t judge paraphrase. The LLM judges meaning but can be talked into subtle strengthening. Jev answers the same
          yes/no with a probability, which we use to audit the LLM: agreement above 0.8 passes, anything uncertain or disagreeing goes to a human.
          Activation readiness (D2) uses no model at all: hash match + functional check + human approval.
        </p>
      </div>
      {runs.size === 0 && <p className="text-sm text-muted-foreground">No eval runs stored yet.</p>}
      {[...runs.entries()].map(([label, items]) => {
        const mock = items.some((i) => i.jev?.mode === "mock");
        return (
          <section key={label} className="mb-8">
            <h2 className="mb-2 text-sm font-semibold">
              {label}{" "}
              {mock && <span className="ml-2 rounded border border-amber-500/60 px-1.5 py-0.5 text-[10px] font-mono text-amber-500">JEV MOCK</span>}
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Case</th>
                    <th className="py-1 pr-3">Expected</th>
                    <th className="py-1 pr-3">Rules</th>
                    <th className="py-1 pr-3">LLM</th>
                    <th className="py-1 pr-3">Jev P(yes)</th>
                    <th className="py-1 pr-3">Final</th>
                    <th className="py-1">Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r, i) => (
                    <tr key={i} className="border-t border-border align-top">
                      <td className="py-2 pr-3">
                        <div className="font-mono text-xs">{r.input?.case_id}</div>
                        <div className="text-xs text-muted-foreground">{r.input?.description}</div>
                      </td>
                      <td className="py-2 pr-3">{r.expected}</td>
                      <td className="py-2 pr-3 text-xs">{r.rules?.pass ? "no flag" : `no (${(r.rules?.hits ?? []).map((h: any) => h.token).join(", ")})`}</td>
                      <td className="py-2 pr-3">{r.llm ? (r.llm.error ? "error" : r.llm.supported ? "yes" : "no") : "–"}</td>
                      <td className="py-2 pr-3 font-mono">{r.jev ? `${Number(r.jev.p_yes).toFixed(2)}${r.jev.mode === "mock" ? " mock" : ""}` : "–"}</td>
                      <td className="py-2 pr-3 font-medium">{r.final}</td>
                      <td
                        className={`py-2 font-mono text-xs ${
                          r.input?.outcome === "wrong_approve" ? "text-destructive" : r.input?.outcome === "correct" ? "text-emerald-500" : "text-amber-500"
                        }`}
                      >
                        {r.input?.outcome}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}
