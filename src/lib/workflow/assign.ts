import { fnv1a } from "@/lib/hash";

export type Arm = "A" | "B";

/** Stable assignment: the same (experiment, visitor) always gets the same arm,
 *  on any server, any runtime, with no lookup. 50/50 split. */
export function armFor(experimentId: string, visitorId: string): Arm {
  return fnv1a(`${experimentId}:${visitorId}`) % 2 === 0 ? "A" : "B";
}

export const VISITOR_COOKIE = "xp_vid";

export function newVisitorId(): string {
  return crypto.randomUUID();
}
