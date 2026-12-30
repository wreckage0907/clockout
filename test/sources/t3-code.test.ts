import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { t3Threads } from "../../src/sources/t3-code";
import { plantT3, type T3Thread } from "../helpers/t3-db";

async function read(threads: T3Thread[], sql = "") {
  const homeDir = await mkdtemp(join(tmpdir(), "clockout-t3-"));
  const file = await plantT3(join(homeDir, ".t3"), threads);
  if (sql) {
    const db = new DatabaseSync(file);
    db.exec(sql);
    db.close();
  }
  return Object.fromEntries(await t3Threads({ homeDir, env: {} }));
}

describe("t3Threads", () => {
  it("puts a subthread, and a subthread's own, under the thread at the top", async () => {
    const found = await read([
      { id: "top", title: "Fix login", sessions: ["s-top"] },
      { id: "sub", title: "Review it", sessions: ["s-sub"], parent: "top" },
      { id: "deep", title: "Check a detail", sessions: ["s-deep"], parent: "sub" },
      { id: "other", title: "Release notes", sessions: ["s-other"] },
    ]);
    expect(found).toEqual({
      "s-top": { id: "top", title: "Fix login", subthread: false },
      "s-sub": { id: "top", title: "Review it", subthread: true },
      "s-deep": { id: "top", title: "Check a detail", subthread: true },
      "s-other": { id: "other", title: "Release notes", subthread: false },
    });
  });

  it("follows a thread up through one that has no session of its own", async () => {
    const chain: T3Thread[] = [
      { id: "top", title: "Fix login", sessions: ["s-top"] },
      { id: "sub", title: "Review it", sessions: [], parent: "top" },
      { id: "deep", title: "Check a detail", sessions: ["s-deep"], parent: "sub" },
    ];
    const deep = { id: "top", title: "Check a detail", subthread: true };
    expect((await read(chain))["s-deep"]).toEqual(deep);
    const [top, sub, last] = chain as [T3Thread, T3Thread, T3Thread];
    for (const payload of ["{}", "{not json"]) {
      const found = await read(
        [top, { ...sub, sessions: ["s-sub"] }, last],
        `UPDATE orchestration_v2_projection_provider_threads SET payload_json = '${payload}' WHERE thread_id = 'sub'`,
      );
      expect(Object.keys(found)).toEqual(["s-top", "s-deep"]);
      expect(found["s-deep"]).toEqual(deep);
    }
  });

  it("knows every session of a thread that changed agents", async () => {
    const found = await read([{ id: "t", title: "Upgrade", sessions: ["claude-1", "codex-1"] }]);
    expect(Object.keys(found)).toEqual(["claude-1", "codex-1"]);
    expect(found["codex-1"]).toEqual(found["claude-1"]);
  });

  it("keeps a fork you made on its own", async () => {
    const found = await read([
      { id: "t", title: "Fix login", sessions: ["a"] },
      { id: "f", title: "Try it another way", sessions: ["b"], parent: "t", relationship: "fork" },
    ]);
    expect(found.b).toEqual({ id: "f", title: "Try it another way", subthread: false });
  });

  it("has no title for a deleted thread, but still knows its subthreads", async () => {
    const found = await read([
      { id: "t", title: "Deleted thread", sessions: ["a"], deleted: true },
      { id: "s", title: "Review it", sessions: ["b"], parent: "t" },
    ]);
    expect(found.a).toEqual({ id: "t", subthread: false });
    expect(found.b).toEqual({ id: "t", title: "Review it", subthread: true });
  });

  it("stops at threads that name each other as parent", async () => {
    const found = await read([
      { id: "a", title: "A", sessions: ["s-a"], parent: "b" },
      { id: "b", title: "B", sessions: ["s-b"], parent: "a" },
    ]);
    expect(Object.keys(found)).toEqual(["s-a", "s-b"]);
  });

  it("skips a row it can't make sense of and keeps the rest", async () => {
    const found = await read(
      [
        { id: "t", title: "Fix login", sessions: ["a"] },
        { id: "u", title: "Broken", sessions: ["b"] },
        { id: "v", title: "Not started", sessions: ["c"] },
      ],
      `UPDATE orchestration_v2_projection_threads SET payload_json = '{not json' WHERE thread_id = 'u';
       UPDATE orchestration_v2_projection_provider_threads SET payload_json = '{}' WHERE thread_id = 'v';`,
    );
    expect(Object.keys(found)).toEqual(["a"]);
  });

  it("finds nothing without T3 Code, and looks where T3CODE_HOME says", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "clockout-t3-"));
    expect((await t3Threads({ homeDir, env: {} })).size).toBe(0);
    const elsewhere = join(homeDir, "elsewhere");
    await plantT3(elsewhere, [{ id: "t", title: "Fix login", sessions: ["a"] }]);
    expect((await t3Threads({ homeDir, env: {} })).size).toBe(0);
    expect((await t3Threads({ homeDir, env: { T3CODE_HOME: elsewhere } })).size).toBe(1);
  });

  it("fails when the database is damaged or has a layout it doesn't know", async () => {
    await expect(
      read([], "ALTER TABLE orchestration_v2_projection_threads RENAME TO threads_v3"),
    ).rejects.toThrow();
    const homeDir = await mkdtemp(join(tmpdir(), "clockout-t3-"));
    await mkdir(join(homeDir, ".t3", "userdata"), { recursive: true });
    await writeFile(join(homeDir, ".t3/userdata/statev2.sqlite"), "not a database ".repeat(99));
    await expect(t3Threads({ homeDir, env: {} })).rejects.toThrow();
  });
});
