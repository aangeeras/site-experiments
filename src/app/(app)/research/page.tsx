import { DataTable, QuotesTable } from "@/components/research/tables";
import { industryOfQuote, positioningStudy, researchSummary, researchTabs } from "@/lib/workflow/research";

// The built-in research, readable: the voice-of-customer study by Aangeeras (who
// built this tool) and the feature-positioning study the agent reads.

type Row = Record<string, unknown>;

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card/50 p-5">
      <h2 className="text-xl">{title}</h2>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {children}
    </section>
  );
}

export default function ResearchPage() {
  const s = researchSummary();
  const tabs = researchTabs();
  const quotes = tabs.find((t) => t.name === "Message mining")?.tables.flatMap((t) => t.rows) ?? [];
  const study = positioningStudy();
  const asRows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]).filter((x) => x && typeof x === "object") : []);
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="space-y-1">
        <h1 className="text-3xl">The built-in research</h1>
        <p className="text-sm text-muted-foreground">
          A voice-of-customer study by Aangeeras, who built this tool. It&apos;s deep web research into Indian buyers of AI voice agents ({s.date}). {s.quotes} buyer quotes from{" "}
          {s.industries.length} industries, {s.needs.length} shared needs, and {s.vendors} vendors mentioned. The agent reads all of it before writing, together with the
          positioning study below.
        </p>
      </div>

      <Section title="Buyer quotes" note="Every quote with who said it, their company, how far along they were, and where it was found.">
        <QuotesTable rows={quotes.map((q) => ({ ...q, industry: industryOfQuote(q) }))} industries={s.industries} />
      </Section>

      {tabs
        .filter((t) => t.name !== "Message mining")
        .map((t) => (
          <Section key={t.name} title={t.name}>
            {t.tables.map((tb, i) => (
              <DataTable key={i} title={tb.title} rows={tb.rows} columns={tb.columns} />
            ))}
          </Section>
        ))}

      {study && (
        <Section title="Positioning study: competitors and headline options" note="What competitor pages say, which competitors claim each feature, and scored headline candidates.">
          {Object.entries(study)
            .filter(([, v]) => asRows(v).length)
            .map(([k, v]) => (
              <DataTable key={k} title={k.replace(/_/g, " ")} rows={asRows(v)} />
            ))}
        </Section>
      )}
    </div>
  );
}
