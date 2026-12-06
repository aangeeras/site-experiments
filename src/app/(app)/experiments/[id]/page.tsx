import { notFound } from "next/navigation";
import { createServerSupabase } from "@/lib/supabase/server";
import { createServiceSupabase } from "@/lib/supabase/service";
import { loadReport } from "@/lib/workflow/report";
import { ExperimentView } from "@/components/experiment/experiment-view";
import { defaultRequestFor } from "@/lib/workflow/teardown/request";
import { vocStatus } from "@/lib/voc";
import { researchSummary } from "@/lib/workflow/research";
import { RETIRED_RUNS } from "@/lib/retired-runs";

export const dynamic = "force-dynamic";

export default async function ExperimentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || RETIRED_RUNS.has(id.toLowerCase())) notFound();
  const supabase = await createServerSupabase();

  const { data: exp } = await supabase.from("experiments").select("*").eq("id", id).maybeSingle();
  if (!exp) notFound();

  const [{ data: snap }, { data: icps }, { data: revisions }, { data: approvals }, { data: audits }] = await Promise.all([
    supabase.from("page_snapshots").select("blocks, sha256, source_note, image_data_url").eq("experiment_id", id).single(),
    supabase.from("icps").select("*").eq("active", true).order("sort"),
    supabase
      .from("variant_revisions")
      .select("id, rev_no, feedback, changes, content_hash, claim_check, functional_check, projection, created_at")
      .eq("experiment_id", id)
      .order("rev_no", { ascending: false }),
    supabase.from("approvals").select("*").eq("experiment_id", id).order("created_at", { ascending: false }),
    supabase.from("decision_audits").select("*").eq("experiment_id", id).order("created_at", { ascending: false }),
  ]);

  // Stats are computed by code from event counts (service client reads the view).
  // Only while the questions are open (the page refreshes every 2.5 s while working).
  const voc = exp.status === "needs_input" ? vocStatus() : null;
  // The page refreshes every 2.5 s while working: don't ship a stored analysis's full text each time.
  if (exp.teardown_request?.voc) {
    const { full, text, ...rest } = exp.teardown_request.voc;
    void full;
    void text;
    exp.teardown_request = { ...exp.teardown_request, voc: rest };
  }
  const report = exp.decision_rule ? await loadReport(createServiceSupabase(), id).catch(() => null) : null;

  return (
    <ExperimentView
      exp={exp}
      snap={snap}
      icps={icps ?? []}
      revisions={revisions ?? []}
      approvals={approvals ?? []}
      audits={audits ?? []}
      report={report}
      vocStatus={voc}
      research={voc ? researchSummary() : null}
      requestDefaults={defaultRequestFor(exp.input_kind === "url" ? exp.input_ref : null) as Record<string, string>}
    />
  );
}
