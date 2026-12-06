// The ICP chosen in the questions step, and how it is described to the model.
// (The page rating itself is the teardown in ./teardown, run with the system prompt in prompts/system.)

export type Icp = {
  id: string;
  name: string;
  description: string;
  pains: string[];
  goals: string[];
};

export function icpForPrompt(icp: Icp): string {
  return [
    `ICP: ${icp.name}`,
    icp.description,
    icp.pains.length ? `Pains: ${icp.pains.join("; ")}` : "",
    icp.goals.length ? `Goals: ${icp.goals.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
