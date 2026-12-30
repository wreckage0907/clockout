import { join } from "node:path";
import { z } from "zod";
import { openOrThrow } from "./sqlite";

// T3 Code runs the coding agents that are sources here, and keeps which of their sessions belong
// together: a thread, and the subthreads its agent starts, often with another agent. Only ids,
// titles and those links are read, never messages (ADR 0014).

/** Where a session belongs in the app that runs it. */
export interface SessionThread {
  /** The thread at the top: a subthread has its parent's. */
  id: string;
  title?: string;
  /** Another thread's agent started this one. */
  subthread: boolean;
}

const row = z.object({
  /** Null for a thread that has no session (yet); it can still be the link between two others. */
  session: z.string().nullable(),
  thread: z.string(),
  title: z.string().nullable(),
  parent: z.string().nullable(),
});

/** $T3CODE_HOME/userdata/statev2.sqlite, defaulting to ~/.t3. */
function dbPath(ctx: { homeDir: string; env: NodeJS.ProcessEnv }): string {
  return join(ctx.env.T3CODE_HOME || join(ctx.homeDir, ".t3"), "userdata", "statev2.sqlite");
}

/** Every session T3 Code knows, by the id its agent gave it; empty when T3 Code isn't used. */
export async function t3Threads(ctx: {
  homeDir: string;
  env: NodeJS.ProcessEnv;
}): Promise<Map<string, SessionThread>> {
  const out = new Map<string, SessionThread>();
  const db = await openOrThrow(dbPath(ctx));
  if (!db) return out;
  try {
    const rows = db
      .prepare(
        `SELECT json_extract(s.payload_json, '$.nativeThreadRef.nativeId') AS session,
           t.thread_id AS thread,
           CASE WHEN t.deleted_at IS NULL THEN t.title END AS title,
           CASE WHEN json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
             THEN json_extract(t.payload_json, '$.lineage.parentThreadId') END AS parent
         FROM orchestration_v2_projection_threads t
         LEFT JOIN orchestration_v2_projection_provider_threads s
           ON s.thread_id = t.thread_id AND json_valid(s.payload_json)
         WHERE json_valid(t.payload_json)`,
      )
      .all()
      .flatMap((raw) => row.safeParse(raw).data ?? []);
    const parents = new Map(rows.map((r) => [r.thread, r.parent]));
    for (const r of rows) {
      if (r.session === null) continue;
      out.set(r.session, {
        id: topOf(r.thread, parents),
        ...(r.title ? { title: r.title } : {}),
        subthread: r.parent !== null,
      });
    }
    return out;
  } finally {
    db.close();
  }
}

function topOf(thread: string, parents: ReadonlyMap<string, string | null>): string {
  const seen = new Set<string>();
  let at = thread;
  for (let up = parents.get(at); up && !seen.has(at); up = parents.get(at)) {
    seen.add(at);
    at = up;
  }
  return at;
}
