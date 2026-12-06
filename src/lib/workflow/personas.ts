import type { Icp } from "./assess";

// Who After v2 is written for: one industry and one group in its buying
// committee. The industries and job titles come from the built-in
// voice-of-customer research (prompts/voc/voc_india.json, "Message mining":
// speakers' designations grouped by vertical). Two groups per industry, not
// one per title: titles in a group want the same page.
//  - Executive buyers approve the purchase and own the outcome.
//  - Champions evaluate the product, run it day to day and argue for it inside
//    the company.
// A persona id is "<industry>:<group>", stored in the experiment's
// teardown_request.industry. Its icp_id is the nearest row of the older ICP
// table, kept only so older screens and the database's ICP column still work.

export type BuyerGroup = "executive" | "champion";

export type Industry = { id: string; name: string; icp_id: string; titles: Record<BuyerGroup, string[]>; where: string };

export const INDUSTRIES: Industry[] = [
  {
    id: "lending",
    name: "Lending",
    icp_id: "growth-lending",
    where: "banks, NBFCs and fintech lenders",
    titles: {
      executive: ["CDO", "CTO", "CIO", "Head of AI & Innovation"],
      champion: ["Business Head – Outbound Sales", "AGM Lead Management", "Head of Customer Experience"],
    },
  },
  {
    id: "insurance",
    name: "Insurance",
    icp_id: "growth-insurance",
    where: "insurers, insurance marketplaces and distributors",
    titles: {
      executive: ["CTO", "CPTO", "COO", "Chief Operations & CX Officer", "CMO"],
      champion: ["Lead AI Product Manager", "DVP AI Initiatives", "Revenue Strategy Manager"],
    },
  },
  {
    id: "wealth",
    name: "Wealth & broking",
    icp_id: "growth-lending",
    where: "asset managers, brokers and wealth platforms",
    titles: {
      executive: ["Head of Digital", "CDO", "ED Strategy, Digital & Technology"],
      champion: ["Head – Contact Centre", "AI Transformation lead", "Customer Success lead"],
    },
  },
  {
    id: "education",
    name: "Education",
    icp_id: "growth-education",
    where: "online higher-ed, upskilling and coaching providers",
    titles: {
      executive: ["CTO", "Group CPO", "Director"],
      champion: ["Product Manager who owns the AI calling programme", "VP Product"],
    },
  },
  {
    id: "healthcare",
    name: "Healthcare",
    icp_id: "growth-healthcare",
    where: "hospital chains, healthtech and diagnostics",
    titles: {
      executive: ["Group CIO", "Chief Product & Technology Officer", "EVP Marketing"],
      champion: ["Digital Marketing Lead – Growth", "Head of Customer Support", "DGM CRM"],
    },
  },
  {
    id: "real-estate",
    name: "Real estate",
    icp_id: "growth-real-estate",
    where: "residential developers, brokerages and property platforms",
    titles: {
      executive: ["Chief AI & Strategy Officer", "CTO", "CIO", "CMO"],
      champion: ["Director AI & Technology"],
    },
  },
  {
    id: "b2b",
    name: "B2B marketplaces",
    icp_id: "ops-contact-centre",
    where: "B2B marketplaces and their sellers",
    titles: {
      executive: ["CPO", "CIO", "Founder"],
      champion: ["Head of Inside Sales", "DGM Customer Support & AI Products", "Product Manager"],
    },
  },
];

export const GROUPS: Record<BuyerGroup, { name: string; line: string }> = {
  executive: { name: "Executive buyers", line: "Approve the purchase and own the outcome." },
  champion: { name: "Champions", line: "Evaluate it, run it day to day and argue for it inside the company." },
};

export function personaId(industry: string, group: BuyerGroup): string {
  return `${industry}:${group}`;
}

export function findPersona(id: string | null | undefined): { industry: Industry; group: BuyerGroup } | null {
  const [ind, group] = String(id ?? "").split(":");
  const industry = INDUSTRIES.find((i) => i.id === ind);
  if (!industry || (group !== "executive" && group !== "champion")) return null;
  return { industry, group };
}

/** The persona as the writer's ICP block: who they are, what they weigh, which next step suits them. */
export function personaIcp(id: string): Icp | null {
  const p = findPersona(id);
  if (!p) return null;
  const { industry, group } = p;
  const titles = industry.titles[group].join(", ");
  const name = `${GROUPS[group].name}, ${industry.name.toLowerCase()}`;
  return group === "executive"
    ? {
        id,
        name,
        description: `Executive buyers at Indian ${industry.where}: ${titles}. They approve the purchase and own the outcome. They read for business results and risk, and usually want to talk to sales before trying anything (lead with the sales next step unless the research says otherwise).`,
        pains: ["Leads go cold before anyone calls back", "Cost per qualified lead", "Brand and compliance risk from what an agent says", "Proving ROI before scaling"],
        goals: ["More qualified pipeline from the same lead volume", "Lower cost per qualified lead", "Control over what the agent says, with an audit trail", "A pilot that proves value quickly"],
      }
    : {
        id,
        name,
        description: `Champions at Indian ${industry.where}: ${titles}. They evaluate the product, set it up, run it day to day and argue for it inside the company. They read for how it works in practice, and usually want to try it themselves first (lead with the platform next step unless the research says otherwise).`,
        pains: ["Callers switch languages and dialects", "Fitting the CRM and telephony they already run", "Keeping scripts, handoffs and quality under control", "Showing their leaders it works"],
        goals: ["Go live quickly on existing systems", "Control the script and when a human takes over", "Every call recorded, transcribed and auditable", "Numbers to show their leaders"],
      };
}
