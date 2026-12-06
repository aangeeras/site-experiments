import "server-only";
import { vocSection, type VocRecord } from "@/lib/voc";
import { SYSTEM_HEAD, SYSTEM_TAIL } from "./system-prompt";

/**
 * The agent's single system prompt (prompts/system/system-prompt.md): the same
 * for every call of a run (each teardown pass, the rebuild, the A/B variant,
 * the re-score), with the task named in the user message. With the built-in
 * voice-of-customer analysis it is identical on every run.
 */
export function buildSystemPrompt(voc: VocRecord | null | undefined): string {
  return SYSTEM_HEAD + vocSection(voc) + SYSTEM_TAIL;
}
