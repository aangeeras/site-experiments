import "server-only";
import { env } from "@/lib/env";
import { createServiceSupabase } from "@/lib/supabase/service";
import { advanceOnce } from "./steps";

// Job driver. Same steps, two transports:
//  - railway (default): run steps in this Node process, one after another.
//  - cloudflare: send a Queue message per step; the queue consumer in
//    worker/custom-worker.ts calls POST /api/jobs/advance, which runs one step
//    and kicks the next. Leases in the DB make both safe to double-fire.

type QueueBinding = { send: (body: unknown) => Promise<void> };

async function cloudflareQueue(): Promise<QueueBinding> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const { env: cf } = await getCloudflareContext({ async: true });
  const q = (cf as unknown as { WORKFLOW_QUEUE?: QueueBinding }).WORKFLOW_QUEUE;
  if (!q) throw new Error("WORKFLOW_QUEUE binding missing (see wrangler.jsonc)");
  return q;
}

const running = new Set<string>(); // only de-dupes within one Node process; the DB lease is the real lock

async function runInline(id: string) {
  if (running.has(id)) return;
  running.add(id);
  try {
    for (let i = 0; i < 20; i++) {
      const more = await advanceOnce(id);
      if (!more) break;
    }
  } catch (e) {
    console.error("[driver] inline run failed", id, e);
  } finally {
    running.delete(id);
  }
}

/** Schedule the experiment's pending step. Returns immediately. */
export async function kick(id: string): Promise<void> {
  if (env.deployTarget === "cloudflare") {
    const q = await cloudflareQueue();
    await q.send({ id });
    return;
  }
  setTimeout(() => void runInline(id), 0);
}

/** Re-kicks steps whose lease expired (crash, redeploy, dropped message). */
export async function sweep(): Promise<number> {
  const db = createServiceSupabase();
  const staleBefore = new Date(Date.now() - 30_000).toISOString();
  const { data } = await db
    .from("experiments")
    .select("id, lease_until")
    .not("pending_step", "is", null)
    .lt("updated_at", staleBefore)
    .limit(50);
  const now = Date.now();
  const stale = (data ?? []).filter((r) => !r.lease_until || new Date(r.lease_until).getTime() < now);
  for (const r of stale) await kick(r.id);
  return stale.length;
}
