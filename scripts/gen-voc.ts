// Builds the voice-of-customer section of the system prompt from the team's
// analysis (prompts/voc/*.json, the living document) into
// src/lib/workflow/teardown/voc-prompt.ts. Run after updating the JSON:
//   npm run gen:voc
//
// How it fits under the 60,000-character limit: see buildVocPrompt in src/lib/voc-text.ts.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { VOC_PROMPT_LIMIT, buildVocPrompt, type Json } from "../src/lib/voc-text";

const dir = "prompts/voc";
const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
if (files.length !== 1) throw new Error(`expected exactly one .json in ${dir}, found ${files.length}`);
const src = JSON.parse(readFileSync(`${dir}/${files[0]}`, "utf8")) as Record<string, Json>;

const { text, quoteLen, label } = buildVocPrompt(src, files[0]);
writeFileSync(
  "src/lib/workflow/teardown/voc-prompt.ts",
  `// GENERATED from ${dir}/${files[0]} by scripts/gen-voc.ts. Edit the JSON, then run: npm run gen:voc\n` +
    `// ${text.length} characters (limit ${VOC_PROMPT_LIMIT}); quotes shortened to at most ${quoteLen} characters.\n` +
    `export const VOC_SOURCE = ${JSON.stringify(`${dir}/${files[0]}`)};\n` +
    `export const VOC_LABEL = ${JSON.stringify(label)};\n` +
    `export const VOC_PROMPT_LIMIT = ${VOC_PROMPT_LIMIT};\n` +
    `export const VOC_PROMPT: string = ${JSON.stringify(text)};\n`
);
console.log(`wrote src/lib/workflow/teardown/voc-prompt.ts: ${text.length} characters, quotes up to ${quoteLen}`);
