import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildDb } from "./sqlite-fixture";

export interface T3Thread {
  id: string;
  title: string;
  /** The agents' own ids for its sessions; more than one after switching agents. */
  sessions: string[];
  parent?: string;
  /** "subagent" for one an agent started; T3 Code has others, e.g. for a fork. */
  relationship?: string;
  deleted?: boolean;
}

const schema = new URL("../fixtures/t3-code/schema.sql", import.meta.url).pathname;

/** A T3 Code data folder at `base` (~/.t3) holding these threads; returns the database's path. */
export async function plantT3(base: string, threads: T3Thread[]): Promise<string> {
  const dir = join(base, "userdata");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "statev2.sqlite");
  await buildDb(schema, file);
  const db = new DatabaseSync(file);
  const now = "2026-10-16T04:00:00.000Z";
  const thread = db.prepare(
    "INSERT INTO orchestration_v2_projection_threads VALUES (?, 'p', ?, ?, ?, NULL, ?, ?)",
  );
  const session = db.prepare(
    "INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, 'x', 'idle', ?, ?, 'x')",
  );
  for (const t of threads) {
    const lineage = {
      parentThreadId: t.parent ?? null,
      relationshipToParent: t.parent ? (t.relationship ?? "subagent") : null,
      rootThreadId: t.parent ?? t.id,
    };
    thread.run(t.id, t.title, now, now, t.deleted ? now : null, JSON.stringify({ lineage }));
    for (const nativeId of t.sessions) {
      const ref = { nativeThreadRef: { nativeId, strength: "strong" } };
      session.run(`pt-${nativeId}`, t.id, now, JSON.stringify(ref));
    }
  }
  db.close();
  return file;
}
