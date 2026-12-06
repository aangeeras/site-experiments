import type { Block } from "./blocks";

// The page's two next steps besides reading on: build an agent on the platform,
// or talk to sales. Calls to action may only lead to these existing
// destinations; tracking counts a click on either as a conversion.

export type DestinationKind = "platform" | "sales";
export type Destination = { kind: DestinationKind; href: string; label: string };
export type Destinations = Partial<Record<DestinationKind, Destination>>;

const SALES = /\b(contact|talk to|sales|book a (demo|call|meeting)|request a demo|schedule|get in touch|speak)\b/i;
const usable = (href?: string) => !!href && !/^(#|javascript:|mailto:|tel:)/i.test(href);

/**
 * Platform: the primary CTA chosen in step 2 (on Sarvam, "Build an agent").
 * Sales: the first other button or link whose label reads as sales/contact.
 */
export function destinationsOf(blocks: Block[], primaryCtaId: string | null): Destinations {
  const out: Destinations = {};
  const primary = blocks.find((b) => b.id === primaryCtaId && b.kind === "cta");
  if (primary && usable(primary.href)) out.platform = { kind: "platform", href: primary.href!, label: primary.text };
  const sales = blocks.find((b) => b.kind === "cta" && usable(b.href) && b.href !== out.platform?.href && SALES.test(b.text));
  if (sales) out.sales = { kind: "sales", href: sales.href!, label: sales.text };
  return out;
}

/** Which destination a link goes to, if either. */
export function kindOfHref(href: string | undefined | null, d: Destinations): DestinationKind | null {
  if (!href) return null;
  const norm = (h: string) => h.replace(/\/+$/, "").replace(/^https?:\/\/[^/]+/, "");
  for (const k of ["platform", "sales"] as const) {
    const t = d[k];
    if (t && (href === t.href || norm(href) === norm(t.href))) return k;
  }
  return null;
}

export function destinationsForPrompt(d: Destinations): string {
  const line = (k: DestinationKind, name: string) =>
    d[k] ? `- ${k} (${name}): ${d[k]!.href} (today labelled "${d[k]!.label}")` : `- ${k} (${name}): none on this page`;
  return `THE TWO DESTINATIONS (the only places a call to action may lead):\n${line("platform", "build an agent")}\n${line("sales", "talk to sales")}`;
}
