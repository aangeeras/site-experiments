import { z } from "zod";

// The master prompt's <teardown_request>. Every field except the target is
// optional; empty fields fall back to the prompt's defaults and the
// teardown states the assumption it made.

export const TeardownRequestSchema = z.object({
  company_context: z.string().max(4000).default(""),
  additional_pages_in_scope: z.array(z.string().url()).max(3).default([]),
  traffic_source_and_ad_copy: z.string().max(2000).default(""),
  target_audience_override: z.string().max(2000).default(""),
  primary_conversion_goal: z.string().max(500).default(""),
  messaging_data: z.string().max(12000).default(""),
  competitors_to_compare_against: z.string().max(2000).default(""),
  items_to_skip_or_add: z.string().max(2000).default(""),
  other_instructions: z.string().max(2000).default(""),
});
export type TeardownRequest = z.infer<typeof TeardownRequestSchema>;

/** The filled-in example from the master prompt: used as the default when the
 *  page is the one it was written for. */
export const PROMPT_DEFAULT_REQUEST = {
  target_url: "https://www.sarvam.ai/voice-agents/lead-qualification",
  company_context:
    "Sarvam AI builds voice agents (AI phone agents) for Indian enterprises. This page sells the lead-qualification use case: the agent calls inbound leads, qualifies them, and hands off or books next steps. The buyer is B2B: sales/marketing/growth leaders and ops teams in lending, insurance, real estate, education, healthcare and similar high-lead-volume businesses.",
};

/** Pre-fill for the questions step: the prompt's own context for its own page. */
export function defaultRequestFor(url: string | null | undefined): Partial<TeardownRequest> {
  try {
    if (url && new URL(url).hostname.replace(/^www\./, "") === "sarvam.ai") {
      return { company_context: PROMPT_DEFAULT_REQUEST.company_context };
    }
  } catch {
    /* not a URL */
  }
  return {};
}

export function requestForPrompt(url: string | null, r: TeardownRequest, audience: string, goal: string): string {
  const f = (v: string) => (v.trim() ? v.trim() : "");
  return `<teardown_request>
  <target_url>${url ?? "(uploaded file or pasted copy, no URL)"}</target_url>
  <company_context>${f(r.company_context)}</company_context>
  <additional_pages_in_scope>${r.additional_pages_in_scope.join(", ")}</additional_pages_in_scope>
  <traffic_source_and_ad_copy>${f(r.traffic_source_and_ad_copy)}</traffic_source_and_ad_copy>
  <target_audience_override>${f(r.target_audience_override) || audience}</target_audience_override>
  <primary_conversion_goal>${f(r.primary_conversion_goal) || goal}</primary_conversion_goal>
  <messaging_data>${f(r.messaging_data)}</messaging_data>
  <competitors_to_compare_against>${f(r.competitors_to_compare_against)}</competitors_to_compare_against>
  <items_to_skip_or_add>${f(r.items_to_skip_or_add)}</items_to_skip_or_add>
  <other_instructions>${f(r.other_instructions)}</other_instructions>
</teardown_request>`;
}
