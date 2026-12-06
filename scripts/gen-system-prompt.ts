// Builds the agent's single system prompt from prompts/system/ into
// src/lib/workflow/system-prompt.ts (a TS module: the Worker has no filesystem).
// Run after editing anything in prompts/system/ or the checklist:
//   npm run gen:prompt
// How it is assembled: src/lib/workflow/assemble-system-prompt.ts.
import { readFileSync, writeFileSync } from "node:fs";
import { assembleSystemPrompt } from "../src/lib/workflow/assemble-system-prompt";

const { head, tail } = assembleSystemPrompt((f) => readFileSync(`prompts/system/${f}`, "utf8"));
writeFileSync(
  "src/lib/workflow/system-prompt.ts",
  `// GENERATED from prompts/system/ by scripts/gen-system-prompt.ts. Edit those files, then run: npm run gen:prompt\n` +
    `// The system prompt is SYSTEM_HEAD + the run's voice-of-customer section + SYSTEM_TAIL (see buildSystemPrompt).\n` +
    `export const SYSTEM_HEAD: string = ${JSON.stringify(head)};\n` +
    `export const SYSTEM_TAIL: string = ${JSON.stringify(tail)};\n`
);
console.log(`wrote src/lib/workflow/system-prompt.ts: ${head.length + tail.length} characters around the voice-of-customer section`);
