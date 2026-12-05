// Regenerates src/lib/workflow/teardown/master-prompt.ts from prompts/teardown-master.md
// (a TS module so it works on Cloudflare Workers, which have no filesystem).
import { readFileSync, writeFileSync } from "node:fs";
const md = readFileSync("prompts/teardown-master.md", "utf8");
writeFileSync(
  "src/lib/workflow/teardown/master-prompt.ts",
  `// GENERATED from prompts/teardown-master.md by scripts/gen-prompt.mjs. Edit the .md, then run: npm run gen:prompt\nexport const MASTER_PROMPT = ${JSON.stringify(md)};\n`
);
console.log("wrote master-prompt.ts", md.length, "chars");
