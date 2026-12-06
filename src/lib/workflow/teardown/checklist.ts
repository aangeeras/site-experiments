// The master prompt's <checklist>, as data. Wording kept from the prompt.
// Scores are produced by the model; totals and rollups are computed in code
// (rollup.ts) so they are always arithmetically right.

export type Pillar = "Motivation" | "Value" | "Anxiety" | "CTA";

export type Check = {
  id: string;
  requirement: number;
  pillar: Pillar;
  item: string;
  adapt?: string;
  naWhen?: string;
  note?: string;
};

export const REQUIREMENTS: Record<number, string> = {
  1: "Orient Upon Entrance",
  2: "Appeal to User Motivation",
  3: "Convey Unique Value",
  4: "Establish Credibility",
  5: "Address Objections/Fears",
  6: "Present the Offer",
  7: "Form Design",
};

/** Which funnel page a requirement is judged on (the "Relevant Funnel Page(s)" column). */
export const REQUIREMENT_PAGES: Record<number, string> = {
  1: "Landing page (hero)",
  2: "Landing page",
  3: "Landing page",
  4: "Landing page (all sections)",
  5: "Landing page (skepticism section + FAQ)",
  6: "Landing page (hero CTA, climax, final CTA)",
  7: "Post-CTA form / form on page",
};

const FORM_NA =
  "there is no form on the page and you could not reach the post-CTA form (e.g. it sits behind login). Mark every Form Design row N/A with that reason rather than guessing.";

export const CHECKLIST: Check[] = [
  {
    id: "1.1", requirement: 1, pillar: "Value",
    item: "Does the header copy explain WHAT the product/service is?",
    adapt: "a visitor should understand within seconds that this is an AI agent that makes and takes phone calls to qualify leads, not a chatbot, dialer, or generic LLM API. Judge whether the headline works as a UVP: a desired outcome, not just a description.",
  },
  {
    id: "1.2", requirement: 1, pillar: "Motivation",
    item: "Does the header copy match the pre-click ad or SERP copy?",
    adapt: "compare the hero headline to the ad copy or target keyword in <traffic_source_and_ad_copy> (message match to the intent that brought them).",
    naWhen: "the user supplied no ad copy, keyword or traffic source. Do not guess what the ad said.",
  },
  {
    id: "1.3", requirement: 1, pillar: "Motivation",
    item: "Does the copy clearly call out WHO the product/service is for?",
    adapt: "look for named roles (sales, growth, contact-centre ops), industries, company size, or market (Indian enterprises, multilingual customers).",
  },
  {
    id: "1.4", requirement: 1, pillar: "CTA",
    item: "Is there a clear, visually dominant page goal that leads further into the funnel?",
    adapt: "is there one primary action (e.g. build an agent, book a demo, hear a sample call), or do competing CTAs, nav links and site-wide banners dilute it?",
  },
  {
    id: "2.1", requirement: 2, pillar: "Motivation",
    item: "Does the copy focus on the acquisition of desired outcome(s) or the elimination of pain point(s)?",
    adapt: "outcomes like more qualified pipeline, faster speed-to-lead, lower cost per qualified lead, reps freed from cold leads. Pains like leads going cold, missed calls at volume, inconsistent qualification, language barriers. Also check for purchase prompts: the trigger moments (a campaign spike, a new project launch, SDR attrition, a lead backlog) that make a buyer act now.",
  },
  {
    id: "2.2", requirement: 2, pillar: "Motivation",
    item: "Are these desires / pain points described specifically and vividly?",
    adapt: "specific means numbers, timeframes and recognisable scenarios (e.g. \"a lead who filled a form at 11pm gets a call in Hindi within a minute\"), not \"improve efficiency\".",
  },
  {
    id: "2.3", requirement: 2, pillar: "Motivation",
    item: "Does the copy clearly bridge the product/service to the acquisition of these desires?",
    adapt: "does it explain how the agent produces the outcome (calls instantly, asks qualifying questions, syncs to CRM, routes hot leads to humans)?",
  },
  {
    id: "3.1", requirement: 3, pillar: "Value",
    item: "Does the copy clearly explain what advantages the product/service has over other existing solutions?",
    adapt: "alternatives include human SDR/telecaller teams, outsourced BPOs, IVR, other voice-AI vendors, and global LLM voice platforms. Look for differentiators such as Indic-language and code-mixed speech, accents, latency, own models, data residency, cost per call. Check that the page shows the buyer's dealbreaker requirements are met (e.g. their languages, their CRM, their telephony), and whether any delightful features are surfaced.",
  },
  {
    id: "3.2", requirement: 3, pillar: "Value",
    item: "Does the copy support claims of these advantages with objective proof points?",
    adapt: "sourced metrics (qualification rate, connect rate, cost reduction, latency in ms, number of languages, accuracy benchmarks), case-study numbers with a named customer. Unsourced or unlabelled metrics score 1 at most.",
  },
  {
    id: "3.3", requirement: 3, pillar: "Value",
    item: "Does the copy support claims of these advantages with clear demonstrations and/or previews?",
    adapt: "for a voice product the strongest demo is hearing it. Audio samples, a \"call me now\" demo, recorded call with transcript, or video of the builder score highest. Static mock chat cards score 1 at most.",
  },
  {
    id: "4.1", requirement: 4, pillar: "Value",
    item: "Does the copy include endorsements from customers who fit the target market?",
    adapt: "named testimonials or case studies from businesses that use voice agents for lead qualification (or a close use case). Logo bars count, but score 1 if logos are not tied to this use case or have no quote.",
  },
  {
    id: "4.2", requirement: 4, pillar: "Value",
    item: "Does the copy include endorsements from high-profile media?",
    adapt: "for B2B AI, also count analyst coverage, notable investors, government or industry partnerships, awards and benchmarks.",
  },
  {
    id: "4.3", requirement: 4, pillar: "Value",
    item: "Does the copy include impressive metrics that summarize the product's popularity?",
    adapt: "e.g. calls handled, minutes processed, number of enterprises, agents deployed, languages supported.",
  },
  {
    id: "4.4", requirement: 4, pillar: "Anxiety",
    item: "Are these testimonials/endorsements easily verifiable?",
    adapt: "full name, role, company, photo, link to case study, or a public source. Anonymous or unattributed claims score 0 or 1.",
  },
  {
    id: "5.1", requirement: 5, pillar: "Anxiety",
    item: "Does the copy offer any guarantees or other reassurances to minimize perceived risk?",
    adapt: "for enterprise buyers: security certifications (SOC 2, ISO 27001), data privacy and residency, DPDP Act / TRAI / DND compliance, call-recording consent, human handoff, pilot or proof-of-concept offers, free credits, SLAs. Perceived risks here include brand risk (an AI saying the wrong thing to a customer), compliance risk, and implementation risk.",
  },
  {
    id: "5.2", requirement: 5, pillar: "Anxiety",
    item: "Does the copy clearly address conversion-critical questions from prospects?",
    adapt: "the uncertainties and objections a buyer of voice AI has before talking to sales: Will it sound robotic? Which languages and accents? How does it integrate with our CRM and telephony? What does it cost per call/minute? How long to go live? What happens when the lead asks something off-script? Can it hand off to a human? An FAQ counts only if it answers these, not generic questions.",
  },
  {
    id: "6.1", requirement: 6, pillar: "CTA",
    item: "Does the CTA copy focus on acquiring value or a desired outcome?",
    adapt: "compare outcome-led CTAs (\"Qualify your first 100 leads free\", \"Hear it call a lead\") with task-led ones (\"Build an agent\", \"Contact us\").",
  },
  {
    id: "6.2", requirement: 6, pillar: "CTA",
    item: "Is the CTA the most visually dominant element in the viewport?",
    adapt: "judge the first viewport on desktop and mobile. Promo banners, nav and decorative visuals competing with the CTA lower the score.",
  },
  {
    id: "6.3", requirement: 6, pillar: "CTA",
    item: "Does the CTA copy make it clear what the user will get upon converting?",
    adapt: "does the user know whether clicking leads to a self-serve builder, a signup wall, a sales call, or a demo booking, and whether it is free?",
  },
  {
    id: "6.4", requirement: 6, pillar: "CTA",
    item: "Does the offer consciously maximize value and minimize cost, both visually and verbally?",
    adapt: "for B2B this means the visible \"cost\" of converting (time, sales call, commitment, unclear pricing) versus the value stated near the CTA (free credits, templates, time-to-live, no-code). Missing pricing signal is a cost. Check for a climax section that summarises the offer before the final CTA.",
  },
  {
    id: "6.5", requirement: 6, pillar: "CTA",
    item: "Does the offer include any time-sensitive incentives to increase urgency to act?",
    adapt: "for enterprise B2B, artificial scarcity can hurt trust. Credit legitimate urgency: limited pilot slots, launch credits, the cost of each day leads go uncalled. Score 0 if there is none, but in the solution suggest only urgency that fits an enterprise buyer.",
    naWhen: "the user says urgency is off-brand or not relevant.",
  },
  { id: "7.1", requirement: 7, pillar: "Anxiety", item: "Does the form ask for the least amount of information required to complete the transaction or qualify a lead?", naWhen: FORM_NA },
  { id: "7.2", requirement: 7, pillar: "Anxiety", item: "Is the layout of input fields as simple as possible (single column, ideally)?", naWhen: FORM_NA },
  { id: "7.3", requirement: 7, pillar: "Anxiety", item: "Are the input labels easily and always visible (i.e. not relying on placeholder copy)?", naWhen: FORM_NA },
  { id: "7.4", requirement: 7, pillar: "Anxiety", item: "Are input field formats carefully chosen to minimize errors and effort? (e.g. phone field with country code, work-email validation, dropdowns for company size)", naWhen: FORM_NA },
  {
    id: "7.5", requirement: 7, pillar: "Anxiety",
    item: "Does the form clearly and visibly explain what the user error is, where it is located, and how to fix it?",
    naWhen: FORM_NA,
    note: "This tool cannot trigger validation in a live browser; judge only from the form markup (required attributes, error containers).",
  },
  { id: "7.6", requirement: 7, pillar: "Anxiety", item: "Does the form avoid making the user start again if there's an error?", naWhen: FORM_NA },
  {
    id: "7.7", requirement: 7, pillar: "Anxiety",
    item: "Does the page include any trust icons/logos for secure payment, etc.?",
    adapt: "for a lead-gen or signup form, read this as trust signals at the form: privacy note, \"no spam\", security badges, customer logos.",
    naWhen: "the form neither takes payment nor asks for sensitive data and the user did not ask for this check.",
  },
  {
    id: "7.8", requirement: 7, pillar: "Anxiety",
    item: "Does the form include a way to get help if payment isn't working?",
    adapt: "for non-payment forms, read this as a visible way to reach a human (email, phone, chat) if the form or signup fails.",
    naWhen: FORM_NA,
  },
  {
    id: "7.9", requirement: 7, pillar: "Anxiety",
    item: "Does the form include some copy that helps bolster the confidence & interest of the user at the moment of purchase? (i.e. a glowing testimonial, list of what you're getting, reiterate a risk-free guarantee, etc.)",
    adapt: "at the moment of submitting, e.g. \"What happens next: a specialist calls within 24 hours\", a short testimonial, what the demo will cover.",
    naWhen: FORM_NA,
  },
];

export function checklistForPrompt(ids?: string[]): string {
  return CHECKLIST.filter((c) => !ids || ids.includes(c.id))
    .map(
      (c) =>
        `${c.id} [${c.pillar}] (${REQUIREMENTS[c.requirement]}) ${c.item}` +
        (c.adapt ? `\n  Adapt: ${c.adapt}` : "") +
        (c.naWhen ? `\n  N/A when: ${c.naWhen}` : "") +
        (c.note ? `\n  Note: ${c.note}` : "")
    )
    .join("\n");
}

/** The whole checklist for the system prompt, grouped under its Conversion Requirements. */
export function checklistForSystemPrompt(): string {
  return Object.entries(REQUIREMENTS)
    .map(([n, name]) => {
      const rows = CHECKLIST.filter((c) => c.requirement === Number(n));
      return `${n}. ${name} (judged on: ${REQUIREMENT_PAGES[Number(n)]})\n${checklistForPrompt(rows.map((c) => c.id))}`;
    })
    .join("\n\n");
}
