import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { createServerSupabase } from "@/lib/supabase/server";
import { StatusBadge } from "@/components/experiment/status-badge";

export const dynamic = "force-dynamic";

// Earlier runs are hidden from this list: everything before the last run made
// before this moment (the sample run). That run and any run started later are
// listed. Nothing is deleted; a hidden run still opens from its own link.
const HIDE_RUNS_BEFORE_LAST_RUN_AT = "2026-12-06T18:06:00Z";

export default async function ExperimentsPage() {
  const supabase = await createServerSupabase();
  const { data: all, error } = await supabase
    .from("experiments")
    .select("id, title, status, input_kind, input_ref, icp_id, created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  const t = (x: string) => new Date(x).getTime();
  const lastRun = (all ?? []).find((r) => t(r.created_at) <= t(HIDE_RUNS_BEFORE_LAST_RUN_AT));
  const rows = (all ?? []).filter((r) => !lastRun || t(r.created_at) >= t(lastRun.created_at));

  return (
    <div>
      <PageHeader
        title="Experiments"
        description="Each run: page → ICP → rating → variant → approval → A/B test → findings."
        actions={
          <Link href="/experiments/new">
            <Button>New experiment</Button>
          </Link>
        }
      />
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      {!rows?.length ? (
        <p className="text-sm text-muted-foreground">No experiments yet.</p>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border">
          {rows.map((r) => (
            <Link key={r.id} href={`/experiments/${r.id}`} className="flex items-center gap-4 px-4 py-3 hover:bg-muted/50">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{r.title ?? r.input_ref ?? r.id}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {r.input_kind} · {r.input_ref ?? "pasted"} · {new Date(r.created_at).toLocaleString()}
                </div>
              </div>
              <StatusBadge status={r.status} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
