import { checklistForSystemPrompt } from "./teardown/checklist";

/**
 * Assembles the agent's system prompt from prompts/system/ (used by
 * scripts/gen-system-prompt.ts, and by the tests to prove the generated file
 * is up to date). `read` returns a file's text from that folder.
 *
 * system-prompt.md is the template, in the agreed order. Its placeholders:
 *   {{uvp_positioning_json}}  uvp-positioning.json, compacted (content unchanged)
 *   {{reference_example}}     reference-example-petdoors.md
 *   {{uvp_method}}            uvp-method.md
 *   {{editing_method}}        editing-method.md
 *   {{checklist}}             the checklist in teardown/checklist.ts
 *   {{voice_of_customer}}     left for the app: the run's voice-of-customer section
 * Returns the text before and after {{voice_of_customer}}, identical on every run.
 */
export function assembleSystemPrompt(read: (file: string) => string): { head: string; tail: string } {
  const fills: Record<string, string> = {
    uvp_positioning_json: JSON.stringify(JSON.parse(read("uvp-positioning.json"))),
    reference_example: read("reference-example-petdoors.md").trim(),
    uvp_method: read("uvp-method.md").trim(),
    editing_method: read("editing-method.md").trim(),
    checklist: checklistForSystemPrompt(),
  };
  let text = read("system-prompt.md").trim();
  for (const [k, v] of Object.entries(fills)) {
    const marker = `{{${k}}}`;
    if (text.split(marker).length !== 2) throw new Error(`${marker} must appear exactly once in system-prompt.md`);
    text = text.replace(marker, () => v);
  }
  const parts = text.split("{{voice_of_customer}}");
  if (parts.length !== 2) throw new Error("{{voice_of_customer}} must appear exactly once in system-prompt.md");
  const left = text.match(/\{\{[a-z_]+\}\}/g)?.filter((m) => m !== "{{voice_of_customer}}");
  if (left?.length) throw new Error(`unfilled placeholders: ${left.join(", ")}`);
  return { head: parts[0], tail: parts[1] };
}
