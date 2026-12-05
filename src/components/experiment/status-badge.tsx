import { cn } from "@/lib/utils";

const TONE: Record<string, string> = {
  needs_input: "border-amber-500/50 text-amber-500",
  awaiting_approval: "border-amber-500/60 text-amber-500",
  rollout_pending: "border-amber-500/60 text-amber-500",
  active: "border-emerald-500/50 text-emerald-500",
  rolled_out: "border-emerald-500/50 text-emerald-500",
  rejected: "border-muted-foreground/40 text-muted-foreground",
  rollout_rejected: "border-muted-foreground/40 text-muted-foreground",
  failed: "border-destructive/50 text-destructive",
};

export const STATUS_LABEL: Record<string, string> = {
  capturing: "Reading page",
  needs_input: "Needs your answers",
  assessing: "Rating page",
  generating: "Writing variant",
  verifying: "Checking variant",
  awaiting_approval: "Awaiting approval",
  rejected: "Rejected (inactive)",
  active: "A/B test live",
  completed: "Test stopped",
  rollout_pending: "Awaiting rollout approval",
  rolled_out: "Rolled out",
  rollout_rejected: "Rollout rejected",
  failed: "Failed",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-mono whitespace-nowrap",
        TONE[status] ?? "border-border text-muted-foreground"
      )}
    >
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}
