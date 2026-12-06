import type { Icp } from "./assess";

// Who the page versions speak to. Version B (and the teardown) is for the
// business buyer in any industry; version C is for one industry, chosen in
// step 2. Experiments created before this have no industry and keep their ICP.

/** Version B's reader: the business owner of lead conversion, in any industry. */
export const ALL_INDUSTRIES: Icp = {
  id: "all-industries",
  name: "Business buyer, any industry",
  description:
    "The business owner of lead conversion (head of sales, growth, digital, CX or contact centre) at a mid-size or large Indian company in any industry, and the person on their team who would set the agent up.",
  pains: [
    "Leads go cold before anyone calls back",
    "Agents' time goes on leads that were never going to buy",
    "Callers switch languages and dialects the team or a bot can't handle",
    "Every tool has to prove its cost per qualified lead",
  ],
  goals: [
    "Call every lead while intent is fresh",
    "Pass only qualified, briefed leads to people",
    "Stay compliant and in control of what the agent says",
    "Go live quickly on existing systems",
  ],
};

/** The industry chosen for version C (an ICP id), if this experiment has one. */
export function industryOf(teardownRequest: unknown): string | null {
  const v = (teardownRequest as { industry?: unknown } | null)?.industry;
  return typeof v === "string" && v ? v : null;
}
