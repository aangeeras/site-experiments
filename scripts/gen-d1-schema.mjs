// Regenerates src/lib/d1-schema.ts from migrations/*.sql (a TS module, so the
// Worker can apply the schema itself: it has no filesystem).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const files = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
const statements = files.flatMap((f) =>
  readFileSync(`migrations/${f}`, "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s && !/^PRAGMA\b/i.test(s))
);
writeFileSync(
  "src/lib/d1-schema.ts",
  `// GENERATED from migrations/*.sql by scripts/gen-d1-schema.mjs. Edit the .sql, then run: npm run gen:d1-schema\n` +
    `// Every statement is idempotent (IF NOT EXISTS / INSERT OR IGNORE).\n` +
    `export const D1_SCHEMA: readonly string[] = ${JSON.stringify(statements, null, 2)};\n`
);
console.log("wrote src/lib/d1-schema.ts", statements.length, "statements");
