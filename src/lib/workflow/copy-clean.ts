// Research codes (N01–N12, IN-LEN-15), page block ids (b117, b71-b85) and
// "(pending proof)"-style notes belong in the agent's notes and rationale, never
// in copy a visitor reads. The writer is told so; this removes any that slip
// through, and keeps the claims check from reading their digits as numbers.

const CODE = String.raw`(?:IN-(?:EDU|HLT|INS|LEN|RE|WLT|[A-Z]{2,4})-\d{1,3}|N(?:0[1-9]|1[0-9]))`;
const BLOCK = String.raw`b\d{1,4}(?:\s*[-–]\s*b\d{1,4})?`;
const HAS_REF = new RegExp(String.raw`\b(?:${CODE}|${BLOCK})\b|\bpending\b|\bverif(?:y|ication)\b|\bevidence:`, "i");
const PAREN = /\s*\(([^()]*)\)/g;
const FLAG = /\s*\[(?:NEEDS|CHECK)[^\]]*\]/gi;
const BRACKET_CODE = /\s*\[[^\]]*\b(?:IN-[A-Z]{2,4}-\d{1,3}|N(?:0[1-9]|1[0-9]))\b[^\]]*\]/g;
const BARE = new RegExp(String.raw`\s*\b${CODE}\b(?:\s*[·,/]\s*\b${CODE}\b)*`, "g");

/**
 * Copy without research codes, block ids or bracketed notes; everything else
 * untouched. keepFlags leaves "[NEEDS PROOF: …]" markers in place (the rebuilt
 * page's copy shows them to the reviewer; live text never has them).
 */
export function cleanCopy(text: string, opts?: { keepFlags?: boolean }): string;
export function cleanCopy(text: string | undefined, opts?: { keepFlags?: boolean }): string | undefined;
export function cleanCopy(text: string | undefined, opts: { keepFlags?: boolean } = {}): string | undefined {
  if (!text) return text;
  const out = (opts.keepFlags ? text : text.replace(FLAG, ""))
    .replace(BRACKET_CODE, "")
    .replace(PAREN, (m, inner: string) => (HAS_REF.test(inner) ? "" : m))
    .replace(BARE, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/\s*[–—-]\s*([.,;]|$)/gm, "$1")
    .replace(/^[ \t]+|[ \t]+$/gm, "");
  return out.trim();
}
