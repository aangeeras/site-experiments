import { beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { sheetsToText, xlsxToSheets } from "@/lib/xlsx-text";

// The model call is mocked: digestVoc must read every part of a long analysis
// and then merge, and the digest must reach the system prompt block.
const calls: Array<{ system: string; user: string }> = [];
vi.mock("@/lib/llm", () => ({
  jsonCall: vi.fn(async (opts: { system: string; user: string }) => {
    calls.push({ system: opts.system, user: opts.user });
    const merged = opts.user.includes("Merge these part digests");
    return {
      data: {
        overview: merged ? "merged overview" : `part overview ${calls.length}`,
        segments: [],
        motivations: [{ insight: "Want fewer missed leads", quotes: ["we lose half our leads after 7pm"], strength: "strong" }],
        pains: [],
        values: [],
        objections: [{ insight: "Fear the bot sounds robotic", quotes: [], strength: "moderate" }],
        triggers: [],
        customer_language: ["call back in Hindi"],
        avoid: ["AI-powered"],
        relevant_to_audience: "",
        caveats: "",
      },
      usage: { model: "test" },
    };
  }),
}));

const voc = await import("@/lib/voc");



/** A minimal workbook the way Google Sheets exports it (shared strings, two tabs). */
function workbook(): Uint8Array {
  const sheet = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(
      `<workbook xmlns:r="r"><sheets><sheet name="Interviews" sheetId="1" r:id="rId1"/><sheet name="Themes &amp; quotes" sheetId="2" r:id="rId2"/><sheet name="Empty" sheetId="3" r:id="rId3"/></sheets></workbook>`
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>`
    ),
    "xl/sharedStrings.xml": strToU8(
      `<sst><si><t>Customer</t></si><si><t>Quote</t></si><si><r><t>Ravi</t></r><r><t xml:space="preserve"> K</t></r></si><si><t>&quot;We lose leads after 7pm&quot;</t></si></sst>`
    ),
    "xl/worksheets/sheet1.xml": strToU8(
      sheet(
        `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c></row><row r="3"><c r="A3"><v>42</v></c></row>`
      )
    ),
    "xl/worksheets/sheet2.xml": strToU8(sheet(`<row r="1"><c r="A1" t="inlineStr"><is><t>Speed matters</t></is></c></row>`)),
    "xl/worksheets/sheet3.xml": strToU8(sheet("")),
  });
}

describe("reading spreadsheets (every tab)", () => {
  it("reads all tabs, shared and inline strings, rich text and gaps between columns", () => {
    const sheets = xlsxToSheets(workbook());
    expect(sheets.map((s) => s.name)).toEqual(["Interviews", "Themes & quotes", "Empty"]);
    expect(sheets[0].text).toBe('Customer | Quote\nRavi K |  | "We lose leads after 7pm"\n42');
    expect(sheets[1].text).toBe("Speed matters");
    expect(sheetsToText(sheets)).toBe('## Interviews\nCustomer | Quote\nRavi K |  | "We lose leads after 7pm"\n42\n\n## Themes & quotes\nSpeed matters');
  });
});

describe("voice of customer", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("builds the prompt from prompts/voc under 60,000 characters, every quote ID kept (npm run gen:voc)", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { buildVocPrompt } = await import("@/lib/voc-text");
    const { VOC_PROMPT, VOC_LABEL } = await import("@/lib/workflow/teardown/voc-prompt");
    const file = readdirSync("prompts/voc").filter((f) => f.endsWith(".json"))[0];
    const src = JSON.parse(readFileSync(`prompts/voc/${file}`, "utf8"));
    const built = buildVocPrompt(src, file);
    expect(VOC_PROMPT).toBe(built.text); // generated file is up to date
    expect(VOC_LABEL).toBe(built.label);
    expect(VOC_PROMPT.length).toBeLessThan(60_000);
    const rows = src.tabs["Message mining"].tables[0].rows as Array<{ ID: string }>;
    for (const r of rows) expect(VOC_PROMPT).toContain(`${r.ID} | `);
    // Every analysis tab is there.
    for (const tab of Object.keys(src.tabs)) expect(VOC_PROMPT).toContain(`## ${tab}`);
  });

  it("reports the built-in analysis as connected", () => {
    expect(voc.vocStatus()).toMatchObject({ connected: true, ok: true });
  });

  it("puts the built-in analysis into the system prompt verbatim, with no extra model call", async () => {
    const { VOC_PROMPT } = await import("@/lib/workflow/teardown/voc-prompt");
    const ready = await voc.prepareVoc(voc.vocChoiceRecord({ choice: "connected" }), "Growth lead");
    expect(calls.length).toBe(0);
    expect(ready).toMatchObject({ choice: "connected", chars: VOC_PROMPT.length, json: true });
    expect(ready?.full).toBeUndefined(); // not copied into every experiment row
    expect(ready?.digest).toBeUndefined();
    const block = voc.vocSection(ready);
    expect(block).toMatch(/^<voice_of_customer source="Sarvam lead-qualification page/);
    expect(block).toContain(VOC_PROMPT);
    // The same section before and after reading: the built-in analysis never changes the prompt.
    expect(voc.vocSection(voc.vocChoiceRecord({ choice: "connected" }))).toBe(block);
    expect(voc.vocSection(null)).toBe(block);
    expect(voc.vocSection(voc.vocChoiceRecord({ choice: "none" }))).toContain("Not supplied for this run");
  });

  it("keeps a JSON upload's parameters and puts it in the prompt verbatim when it fits", async () => {
    const analysis = { segment: "Insurance growth leads", top_pains: ["missed leads after 7pm"], nps_drivers: { speed: 0.62 }, quotes: [{ ID: "Q1", Quote: "I went with whoever called first" }] };
    const rec = voc.vocChoiceRecord({ choice: "upload", text: JSON.stringify(analysis), label: "Uploaded: voc.json" });
    expect(rec.label).toBe("Uploaded: voc.json (JSON: segment, top_pains, nps_drivers, quotes)");
    const ready = await voc.prepareVoc(rec, "Growth lead");
    expect(calls.length).toBe(0);
    expect(ready?.text).toBeUndefined();
    expect(ready?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const block = voc.vocSection(ready);
    expect(block).toContain("instead of the team's standing analysis");
    expect(block).toContain("segment: Insurance growth leads");
    expect(block).toContain("# top_pains\n- missed leads after 7pm");
    expect(block).toContain("# nps_drivers\nspeed: 0.62");
    expect(block).toContain("ID | Quote\nQ1 | I went with whoever called first");
    // Read once: a retry doesn't read it again.
    expect(await voc.prepareVoc(ready, "Growth lead")).toBe(ready);
  });

  it("reads an upload too long for the prompt in parts, merges, and uses the summary", async () => {
    const long = Array.from({ length: 5000 }, (_, i) => `row ${i}: ${"customer said something useful ".repeat(3)}`).join("\n");
    const ready = await voc.prepareVoc(voc.vocChoiceRecord({ choice: "upload", text: long }), "Growth lead, insurance");
    const parts = calls.filter((c) => c.user.includes("<voc>"));
    expect(parts.length).toBe(3);
    const seen = parts.map((p) => p.user).join("\n");
    expect(seen).toContain("row 0:");
    expect(seen).toContain("row 4999:");
    expect(calls.at(-1)!.user).toContain("Merge these part digests");
    expect(ready?.full).toBeUndefined();
    expect(ready?.digest?.overview).toBe("merged overview");
    const block = voc.vocSection(ready);
    expect(block).toContain('form="summary"');
    expect(block).toContain("too long to include verbatim");
    expect(block).toContain('Want fewer missed leads (strong) — "we lose half our leads after 7pm"');
  });

  it("keeps stored uploads under D1's per-value limit", () => {
    const rec = voc.vocChoiceRecord({ choice: "upload", text: "हिंदी ".repeat(400_000) });
    expect(new TextEncoder().encode(rec.text!).length).toBeLessThanOrEqual(1_400_000);
    expect(rec.truncated).toBe(true);
  });
});
