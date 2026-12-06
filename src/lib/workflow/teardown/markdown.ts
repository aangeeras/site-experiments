import type { Teardown, Tally } from "./schemas";

// The teardown in the master prompt's <output_format>: sections 1-9.

const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n+/g, " ").trim() || "—";
const pct = (t: Tally) => (t.pct === null ? "N/A" : `${t.pct}%`);
const scoreLabel = (s: 0 | 1 | 2 | null, na: string) =>
  s === 2 ? "2 - executed well" : s === 1 ? "1 - needs improvement" : s === 0 ? "0 - not done" : `N/A – ${na || "not applicable"}`;

export function teardownMarkdown(t: Teardown, title?: string): string {
  const L: string[] = [];
  const s = t.synthesis;
  L.push(`# Conversion copy teardown${title ? `: ${title}` : ""}`, "");
  if (t.target_url) L.push(t.target_url, "");

  L.push("## 1. Snapshot", "", s.snapshot, "");
  L.push(
    `Overall: **${t.rollup.overall.earned} / ${t.rollup.overall.possible} (${pct(t.rollup.overall)})**. Weakest pillar: **${t.rollup.weakest_pillar ?? "—"}**.`,
    ""
  );

  L.push("## 2. Assumptions & scope", "");
  L.push("Pages reviewed:");
  for (const p of t.pages_reviewed) L.push(`- ${p.role}: ${p.url} (${p.note})`);
  L.push("", "Could not be loaded or tested:");
  for (const c of t.capture_limits) L.push(`- ${c}`);
  L.push("", `Buyer messaging data: ${t.pass_a.buyer_hypothesis?.source === "messaging_data" ? "supplied by the user" : "hypothesis (no messaging data supplied)"}.`);
  for (const a of s.assumptions) L.push(`- ${a}`);
  L.push("");

  L.push("## 3. Messaging flow audit", "", "| Element | Sub-type | What the buyer needs | What the page says now (quote) | Gap |", "|---|---|---|---|---|");
  for (const r of t.pass_a.rows) L.push(`| ${cell(r.element)} | ${cell(r.sub_type)} | ${cell(r.buyer_needs)} | ${cell(r.page_says)} | ${cell(r.gap)} |`);
  L.push("");

  L.push("## 4. Page architecture audit", "", "| Ideal slot | Status | Page section that fills it | Proof in this section? | Issue |", "|---|---|---|---|---|");
  for (const r of t.pass_b.rows) L.push(`| ${cell(r.slot)} | ${r.status} | ${cell(r.section)} | ${cell(r.proof)} | ${cell(r.issue)} |`);
  if (t.pass_b.ordering_note) L.push("", t.pass_b.ordering_note);
  L.push("");

  L.push(
    "## 5. Scorecard",
    "",
    "| Conversion Requirement | Relevant Funnel Page(s) | Pillar | Checklist Item | Score | Details | Potential Solution |",
    "|---|---|---|---|---|---|---|"
  );
  for (const c of t.checks) {
    L.push(
      `| ${c.requirement}. ${cell(c.requirement_name)}${c.user_added ? " (user-added)" : ""} | ${cell(c.pages)} | ${c.pillar} | ${c.id} ${cell(c.item)} | ${cell(scoreLabel(c.score, c.na_reason))} | ${cell(c.details)} | ${cell(c.score === 2 && !c.solution ? "—" : c.solution)} |`
    );
  }
  L.push("");

  L.push("## 6. Score rollup", "", "| Conversion Requirement | Earned / possible | % |", "|---|---|---|");
  for (const r of t.rollup.by_requirement) L.push(`| ${r.requirement}. ${r.name} | ${r.earned} / ${r.possible} | ${pct(r)} |`);
  L.push(`| **Overall** | **${t.rollup.overall.earned} / ${t.rollup.overall.possible}** | **${pct(t.rollup.overall)}** |`, "");
  L.push("| Pillar | Earned / possible | % |", "|---|---|---|");
  for (const p of t.rollup.by_pillar) L.push(`| ${p.pillar} | ${p.earned} / ${p.possible} | ${pct(p)} |`);
  L.push("");

  // Teardowns made before the rebuild existed carry a messaging flow and an
  // outline; newer ones carry the rebuilt page instead (section 10).
  const mf = s.messaging_flow;
  if (mf) {
    L.push("## 7. Recommended messaging flow", "");
    L.push(`- **UVP:** ${mf.uvp}`);
    L.push(`- **Motivation:** ${mf.motivation.join("; ")}`);
    L.push(`- **Value:** ${mf.value.join("; ")}`);
    L.push(`- **Anxiety:** ${mf.anxiety.join("; ")}`);
    L.push(`- **CTA:** ${mf.cta}`, "");
  }

  if (s.outline.length) {
    L.push("## 8. Recommended page outline", "");
    s.outline.forEach((o, i) => {
      L.push(`${i + 1}. **${o.slot}**: "${o.headline}"`);
      L.push(`   ${o.content}${o.proof ? ` Proof: ${o.proof}.` : ""}${o.reuse ? ` (${o.reuse})` : ""}`);
    });
    L.push("");
  }

  L.push("## 9. Top 5 priority fixes", "");
  for (const f of s.top_fixes) {
    L.push(`${f.rank}. **${f.problem}**`);
    L.push(`   Fix: ${f.fix}`);
    if (f.draft_copy) L.push(`   Draft copy: ${f.draft_copy}`);
    L.push(`   Resolves: ${f.checks.join(", ") || "—"} (${f.pillar || "—"})`);
  }
  L.push("", `Hypothesis for the A/B test: ${t.hypothesis}`, "");

  const rebuilds: Array<[string, Teardown["rebuild"]]> = [
    [t.rebuild_industry ? "10. Rebuilt page: version B, all industries (tested)" : "10. Rebuilt page", t.rebuild],
    ...(t.rebuild_industry
      ? ([[`11. Rebuilt page: version C, ${t.rebuild_industry.industry?.name ?? "one industry"} (proposal, not tested)`, t.rebuild_industry]] as Array<[string, Teardown["rebuild"]]>)
      : []),
  ];
  for (const [title, r] of rebuilds) {
    if (r?.status === "ok") {
      L.push(`## ${title}`, "", r.summary, "");
      if (r.audience) L.push(`**For:** ${r.audience}`);
      if (r.hypothesis) L.push(`**Hypothesis:** ${r.hypothesis}`);
      if (r.cta_plan)
        L.push(
          `**Buttons:** lead with ${r.cta_plan.lead === "sales" ? "Talk to sales" : "Build an agent"}; platform "${r.cta_plan.platform_label}"; sales "${r.cta_plan.sales_label}". ${r.cta_plan.placement}`
        );
      if (r.audience || r.hypothesis || r.cta_plan) L.push("");
      L.push(`**Hero (UVP ${r.hero.score}/50):** ${r.hero.headline}`);
      if (r.hero.subhead) L.push(`${r.hero.subhead}`);
      L.push("");
      if (r.hero_alternatives.length) {
        L.push("Alternatives to test:");
        for (const h of r.hero_alternatives) L.push(`- **${h.headline}**${h.subhead ? ` / ${h.subhead}` : ""} (${h.score}/50): ${h.hypothesis}`);
        L.push("");
      }
      for (const sec of r.sections) {
        L.push(`### ${sec.name}`, "", sec.copy, "");
        if (sec.notes) L.push(`_Why: ${sec.notes}_`, "");
      }
      if (r.after_click) L.push(`**After the click:** ${r.after_click}`, "");
      if (r.open_flags.length || r.auto_flags.length) {
        L.push("### Subject to approval (claims to confirm or remove before launch)", "");
        for (const f of r.open_flags) L.push(`- Needs proof: ${f}`);
        for (const f of r.auto_flags) L.push(`- Not on the current page: ${f}`);
        L.push("");
      }
    } else if (r?.status === "failed") {
      L.push(`## ${title}`, "", `The rebuild did not complete (${r.error}). Retry it from the experiment page.`, "");
    }
  }
  L.push("", `_Generated with ${t.models.join(", ")}. Totals computed in code from the scored checks; N/A rows excluded._`);
  return L.join("\n");
}
