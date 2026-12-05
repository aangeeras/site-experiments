/**
 * Adds a labelled synthetic scenario to an approved experiment.
 *   npm run simulate -- --experiment <id> --scenario clear|inconclusive
 */
const args = process.argv.slice(2);
const arg = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const APP = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");

async function main() {
  const id = arg("experiment");
  const scenario = arg("scenario") ?? "clear";
  if (!id) throw new Error("--experiment <id> is required");
  const res = await fetch(`${APP}/api/experiments/${id}/simulate`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.WORKFLOW_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ scenario }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  console.log(`${body.label}: ${body.visitors} synthetic visitors, true rates A=${body.true_rate.A} B=${body.true_rate.B}, expected verdict ${body.expect}`);
}
main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
