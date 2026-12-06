"use client";

import { useState } from "react";
import { AlertTriangle, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { BRAND_BUTTON, cn } from "@/lib/utils";

// Step 5: approving After v1 for the test. Claims the current page doesn't
// back can be confirmed or removed one by one or all at once, but none has to
// be decided: one click approves the whole page as previewed, with the safe
// wording wherever a claim wasn't confirmed. The approval is tied to the
// page's content hash, so any later change needs a fresh approval.

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const SHOWN = 2;

function ClaimRow({ c, i, editable, busy, onClaim }: { c: Any; i: number; editable: boolean; busy: boolean; onClaim: (i: number, use: "pending" | "safe") => void }) {
  return (
    <div className="grid gap-2 rounded-lg border border-border p-3 text-sm sm:grid-cols-[1fr_1fr_auto]">
      <div>
        <div className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">{c.use_pending ? "Safe wording" : "Safe wording (live now)"}</div>
        <div className={cn("rounded-md border p-2", !c.use_pending ? "border-emerald-400" : "border-border text-muted-foreground")}>{c.after}</div>
      </div>
      <div>
        <div className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">
          With the claim{c.pending_claim ? `: ${c.pending_claim}` : ""}
          {c.use_pending && " (live now)"}
        </div>
        <div className={cn("rounded-md border p-2", c.use_pending ? "border-emerald-400" : "border-border text-muted-foreground")}>{c.pending_after}</div>
      </div>
      {editable && (
        <div className="flex gap-2 sm:flex-col">
          <Button size="sm" variant={c.use_pending ? "default" : "outline"} disabled={busy || c.use_pending} onClick={() => onClaim(i, "pending")}>
            {c.use_pending ? "Confirmed" : "Confirm"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy || !c.use_pending} onClick={() => onClaim(i, "safe")}>
            Remove
          </Button>
        </div>
      )}
    </div>
  );
}

export function ApprovalPanel({
  exp,
  rev,
  busy,
  approvals,
  revisions,
  onClaim,
  onAll,
  onDecide,
  planPanel,
  jev,
}: {
  exp: Any;
  rev: Any;
  busy: string | null;
  approvals: Any[];
  revisions: Any[];
  onClaim: (index: number, use: "pending" | "safe") => void;
  onAll: (use: "pending" | "safe") => void;
  onDecide: (action: "approve" | "revise" | "reject", note: string) => void;
  planPanel?: React.ReactNode;
  jev?: React.ReactNode;
}) {
  const [note, setNote] = useState("");
  const [all, setAll] = useState(false);
  const waiting = exp.status === "awaiting_approval" && !!rev;
  const changes: Any[] = rev?.changes ?? [];
  const pending = changes.map((c, i) => ({ c, i })).filter(({ c }) => c.pending_after);
  const confirmed = pending.filter(({ c }) => c.use_pending).length;
  const shown = all ? pending : pending.slice(0, SHOWN);
  const rest = pending.slice(SHOWN);
  const fc = rev?.functional_check;
  const cc = rev?.claim_check;
  const claimsWord = !cc ? "checking…" : cc.final === "yes" ? "✓ supported" : cc.final === "no" ? "✗ unsupported claims" : "needs your review";

  return (
    <div className="space-y-4">
      {waiting && (
        <p className="text-sm text-muted-foreground">
          Approving starts the test of <b className="text-foreground">Before vs After v1</b>. Any change you ask for makes a new version that needs a fresh approval.
        </p>
      )}

      {pending.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg">Claims waiting for your OK ({pending.length})</h3>
              <p className="text-sm text-muted-foreground">
                Your current page doesn&apos;t back these yet. You don&apos;t have to decide each one: any claim you leave alone goes live with its safe wording.
              </p>
            </div>
            {waiting && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={!!busy || confirmed === pending.length} onClick={() => onAll("pending")}>
                  <Check className="h-3.5 w-3.5" /> Confirm all {pending.length}
                </Button>
                <Button size="sm" variant="outline" disabled={!!busy || confirmed === 0} onClick={() => onAll("safe")}>
                  <X className="h-3.5 w-3.5" /> Remove all {pending.length}
                </Button>
              </div>
            )}
          </div>
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
            <b>
              {confirmed} of {pending.length} confirmed
            </b>{" "}
            · {pending.length - confirmed} will use the safe wording · <span className="text-muted-foreground">confirm only what your team can stand behind</span>
          </div>
          {shown.map(({ c, i }) => (
            <ClaimRow key={i} c={c} i={i} editable={waiting} busy={!!busy} onClaim={onClaim} />
          ))}
          {rest.length > 0 && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              className="w-full rounded-lg border border-dashed border-foreground/40 px-3 py-2 text-center text-sm font-semibold hover:bg-muted"
            >
              {all ? (
                "▴ Show fewer"
              ) : (
                <>
                  ▾ View all {pending.length} claims waiting for your OK{" "}
                  <span className="font-normal text-muted-foreground">
                    ({rest.length} more: {rest.map(({ c }) => c.pending_claim || "a claim").join(", ").slice(0, 160)})
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      )}

      {rev && (
        <details className="rounded-lg border border-border">
          <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">
            Checks run on After v1: claims {claimsWord} · page works {fc ? (fc.passed ? "✓ both buttons go to the right place" : "✗ failed") : "checking…"}
          </summary>
          <div className="space-y-3 border-t border-border p-3 text-sm">
            {cc && (
              <ul className="space-y-1">
                <li>
                  Hard rules: {cc.rules.pass ? "no unsupported numbers, certifications or superlatives" : "flagged"}{" "}
                  {cc.rules.hits.filter((h: Any) => h.kind !== "name").length > 0 && (
                    <span className="text-xs text-muted-foreground">
                      ({cc.rules.hits.filter((h: Any) => h.kind !== "name").map((h: Any) => `${h.kind}: ${h.token}`).join("; ")})
                    </span>
                  )}
                </li>
                <li>
                  Model judge: {cc.llm.supported ? "supported" : "found unsupported wording"}
                  {cc.llm.unsupported?.map((u: Any, k: number) => (
                    <div key={k} className="text-xs text-muted-foreground">
                      “{u.text}”: {u.why}
                    </div>
                  ))}
                </li>
                {jev && <li>Jev audit: {jev}</li>}
              </ul>
            )}
            {fc && (
              <ul className="space-y-1">
                {fc.arms.map((arm: Any) =>
                  arm.checks.map((c: Any, k: number) => (
                    <li key={`${arm.arm}${k}`} className="flex items-start gap-2">
                      {c.ok ? <Check className="mt-0.5 h-4 w-4 text-emerald-600" /> : <X className="mt-0.5 h-4 w-4 text-destructive" />}
                      <span>
                        {arm.arm === "A" ? "Before" : "After v1"}: {c.name}
                        {c.detail && <span className="text-xs text-muted-foreground"> · {c.detail}</span>}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              Revision {rev.rev_no} · fingerprint {String(rev.content_hash).slice(0, 12)}…{rev.feedback && <> · written from feedback: “{rev.feedback}”</>}
            </p>
          </div>
        </details>
      )}

      {planPanel}

      {waiting ? (
        <div className="space-y-3 rounded-xl border-2 border-foreground/80 p-4">
          {fc && !fc.passed && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> The page check failed (see the checks above), so the test can&apos;t start. Write what to change below and click Request changes for a new After v1.
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">Approve After v1 for the test</div>
              <p className="text-sm text-muted-foreground">
                One click approves the whole page as you see it in step 3: {changes.length} changes
                {pending.length > 0 && (
                  <>
                    , with {confirmed} claim{confirmed === 1 ? "" : "s"} confirmed and {pending.length - confirmed} on safe wording
                  </>
                )}
                . Changing anything afterwards needs a fresh approval.
              </p>
            </div>
            <Button size="lg" className={BRAND_BUTTON} disabled={!!busy || (!!fc && !fc.passed)} onClick={() => onDecide("approve", note)}>
              {busy === "approve" ? "Starting the test…" : "Approve the whole page"}
            </Button>
          </div>
          <div className="space-y-2 border-t border-border pt-3">
            <Textarea placeholder="Not happy? Say what to change, then click Request changes (a new After v1 is written from your note)." value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!!busy || note.trim().length < 3} onClick={() => onDecide("revise", note)}>
                Request changes
              </Button>
              <Button variant="ghost" className="text-destructive" disabled={!!busy} onClick={() => onDecide("reject", note)}>
                Reject (no test)
              </Button>
            </div>
          </div>
        </div>
      ) : exp.status === "rejected" ? (
        <p className="text-sm">Rejected. No test runs; the test link shows your current page only.</p>
      ) : !rev ? (
        <p className="text-sm text-muted-foreground">The workflow stops here for your decision once After v1 is ready.</p>
      ) : null}

      {approvals.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {approvals.map((ap) => (
            <li key={ap.id}>
              {new Date(ap.created_at).toLocaleString()} · {ap.kind} · <b>{ap.decision}</b> · revision {revisions.find((r) => r.id === ap.revision_id)?.rev_no ?? "?"}
              {ap.note ? ` · “${ap.note}”` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
