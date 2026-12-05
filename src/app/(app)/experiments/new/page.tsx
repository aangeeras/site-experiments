"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, FileText, Image as ImageIcon, Link2, Loader2, Paperclip, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { StagedProgress, type Stage } from "@/components/experiment/progress";
import { PROMPT_DEFAULT_REQUEST } from "@/lib/workflow/teardown/request";

// One chat-style box: paste a link, paste page copy, or attach a file
// (screenshot, .html, .txt). The kind of input is detected, not chosen.

const ACCEPT = "image/png,image/jpeg,image/webp,.html,.htm,.txt,.md,text/plain,text/html";
const MAX_BYTES = 4 * 1024 * 1024;

type Detected = { kind: "url"; url: string } | { kind: "text"; text: string } | { kind: "file"; file: File } | null;

function asUrl(s: string): string | null {
  const t = s.trim();
  if (!t || /\s/.test(t)) return null;
  if (/^https?:\/\/\S+\.\S+/i.test(t)) return t;
  // bare domain like "example.com/pricing"
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t)) return `https://${t}`;
  return null;
}

function detect(text: string, file: File | null): Detected {
  if (file) return { kind: "file", file };
  const url = asUrl(text);
  if (url) return { kind: "url", url };
  if (text.trim()) return { kind: "text", text };
  return null;
}

/** Capture runs as one request, so stages advance on typical timings; the
 *  last stage holds until the server answers. */
function captureStages(input: NonNullable<Detected>): Stage[] {
  if (input.kind === "url")
    return [
      { key: "fetch", label: "Fetching the page", expectedMs: 5000 },
      { key: "blocks", label: "Finding headings, copy and buttons", expectedMs: 1500 },
      { key: "save", label: "Saving the baseline", expectedMs: 1000 },
    ];
  if (input.kind === "file" && input.file.type.startsWith("image/"))
    return [
      { key: "upload", label: "Uploading the screenshot", expectedMs: 1500 },
      { key: "vision", label: "Reading the screenshot with the vision model", expectedMs: 25000 },
      { key: "rebuild", label: "Rebuilding it as a page", expectedMs: 1500 },
    ];
  return [
    { key: "upload", label: input.kind === "file" ? "Uploading the file" : "Sending the copy", expectedMs: 800 },
    { key: "blocks", label: "Finding headings, copy and buttons", expectedMs: 1200 },
    { key: "save", label: "Saving the baseline", expectedMs: 800 },
  ];
}

function stageAt(stages: Stage[], elapsed: number) {
  let acc = 0;
  for (let i = 0; i < stages.length - 1; i++) {
    if (elapsed < acc + stages[i].expectedMs) return { index: i, startedOffset: acc };
    acc += stages[i].expectedMs;
  }
  return { index: stages.length - 1, startedOffset: acc };
}

function fileLabel(f: File) {
  const kb = f.size < 1024 * 1024 ? `${Math.max(1, Math.round(f.size / 1024))} KB` : `${(f.size / 1024 / 1024).toFixed(1)} MB`;
  return `${f.name} · ${kb}`;
}

export default function NewExperimentPage() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sent, setSent] = useState<{ at: number; stages: Stage[]; done: boolean } | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!sent || sent.done) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [sent]);
  const fileInput = useRef<HTMLInputElement>(null);

  const input = detect(text, file);

  function attach(f: File | null | undefined) {
    setErr(null);
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setErr("That file is larger than 4 MB.");
      return;
    }
    setFile(f);
    setPreview(f.type.startsWith("image/") ? URL.createObjectURL(f) : null);
  }

  function clearFile() {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function send() {
    if (!input || busy) return;
    setErr(null);
    setBusy(true);
    // send() only runs from a click/keypress handler, never during render.
    // eslint-disable-next-line react-hooks/purity
    const startedAt = Date.now();
    setNow(startedAt);
    setSent({ at: startedAt, stages: captureStages(input), done: false });
    try {
      let res: Response;
      if (input.kind === "file") {
        const fd = new FormData();
        fd.set("file", input.file);
        res = await fetch("/api/experiments", { method: "POST", body: fd });
      } else {
        res = await fetch("/api/experiments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input.kind === "url" ? { url: input.url } : { text: input.text }),
        });
      }
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setSent((s) => (s ? { ...s, done: true } : s));
      setTimeout(() => router.push(`/experiments/${body.id}`), 400);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setSent(null);
      setBusy(false);
    }
  }

  const hint =
    input?.kind === "url"
      ? { icon: Link2, text: `Link detected: I'll read ${input.url}` }
      : input?.kind === "file"
        ? {
            icon: input.file.type.startsWith("image/") ? ImageIcon : FileText,
            text: input.file.type.startsWith("image/")
              ? "Screenshot: I'll transcribe it and rebuild the page"
              : "File: I'll read the page from it" + (text.trim() ? " (the typed text is ignored)" : ""),
          }
        : input?.kind === "text"
          ? { icon: FileText, text: "Page copy: one block per line; # for headings, - for bullets" }
          : null;

  const busyLabel =
    input?.kind === "file" && input.file.type.startsWith("image/")
      ? "Reading the screenshot…"
      : input?.kind === "url"
        ? "Fetching the page…"
        : "Reading the page…";

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-10rem)] max-w-2xl flex-col justify-center gap-6">
      <div className="space-y-2 text-center">
        <h1 className="text-2xl font-semibold">Which page should we improve?</h1>
        <p className="text-sm text-muted-foreground">
          Paste a link or the page copy, or attach a screenshot, HTML or text file. I&apos;ll ask which ICP it&apos;s for, rate it,
          and draft a variant. Nothing goes live without your approval.
        </p>
      </div>

      {sent ? (
        <div className="rounded-2xl border border-border bg-card/60 p-5 shadow-sm">
          {(() => {
            const elapsed = Math.max(0, now - sent.at);
            const { index, startedOffset } = stageAt(sent.stages, elapsed);
            return (
              <StagedProgress
                stages={sent.stages}
                current={sent.done ? sent.stages.length : index}
                stageStartedAt={sent.at + startedOffset}
                startedAt={sent.at}
                done={sent.done}
                detail={
                  sent.done
                    ? "Opening the experiment…"
                    : "Next I'll ask which ICP this page is for and which button counts as a conversion."
                }
              />
            );
          })()}
        </div>
      ) : (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          attach(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          "rounded-2xl border bg-card/60 shadow-sm transition-colors focus-within:border-primary/60",
          dragging ? "border-primary border-dashed bg-primary/5" : "border-border"
        )}
      >
        {file && (
          <div className="flex items-center gap-3 border-b border-border/60 px-3 py-2">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="" className="h-12 w-12 rounded object-cover" />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded bg-muted">
                <FileText className="h-5 w-5 text-muted-foreground" />
              </div>
            )}
            <span className="min-w-0 flex-1 truncate text-sm">{fileLabel(file)}</span>
            <button type="button" onClick={clearFile} className="rounded p-1 hover:bg-muted" aria-label="Remove attachment" disabled={busy}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <textarea
          autoFocus
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          onPaste={(e) => {
            const img = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
            if (img) {
              e.preventDefault();
              attach(img);
            }
          }}
          rows={Math.min(12, Math.max(3, text.split("\n").length))}
          placeholder="Paste a link (https://…) or the page copy, or attach a file…"
          aria-label="Page link, copy, or attachment"
          className="block w-full resize-none bg-transparent px-4 pt-4 pb-2 text-sm outline-none placeholder:text-muted-foreground"
        />

        <div className="flex items-center gap-2 px-2 pb-2">
          <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={(e) => attach(e.target.files?.[0])} />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Attach a file"
          >
            <Paperclip className="h-4 w-4" />
            Attach
          </button>
          <div className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {busy ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busyLabel}
              </span>
            ) : hint ? (
              <span className="inline-flex items-center gap-1.5">
                <hint.icon className="h-3.5 w-3.5 shrink-0" /> {hint.text}
              </span>
            ) : (
              "Screenshot, .html or .txt up to 4 MB · drop or paste images here"
            )}
          </div>
          <button
            type="button"
            onClick={() => void send()}
            disabled={!input || busy}
            aria-label="Send"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-30"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
      </div>

      )}

      {!sent && !text && !file && (
        <div className="-mt-3 flex flex-wrap justify-center gap-2 text-xs">
          <span className="text-muted-foreground">Try:</span>
          <button
            type="button"
            onClick={() => setText(PROMPT_DEFAULT_REQUEST.target_url)}
            className="rounded-full border border-border px-2.5 py-1 hover:bg-muted"
          >
            Sarvam · lead-qualification voice agents
          </button>
        </div>
      )}

      {err && <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</div>}
    </div>
  );
}
