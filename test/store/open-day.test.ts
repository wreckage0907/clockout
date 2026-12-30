import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDay } from "../../src/collect";
import type { Activity } from "../../src/core/types";
import type { Source } from "../../src/sources/types";
import { DayStore } from "../../src/store/json-store";
import { FIXTURE_DATE, fixtureConfig } from "../helpers/fixture-day";
import { plantT3 } from "../helpers/t3-db";

const claudeDir = new URL("../fixtures/claude", import.meta.url).pathname;
const config = fixtureConfig({ sources: [{ type: "claude-code" }] });
const ctx = (dir: string) => ({
  homeDir: "/home/dev",
  env: { CLAUDE_CONFIG_DIR: dir },
  resolveRepo: async () => "acme/api",
});

async function store() {
  return new DayStore(await mkdtemp(join(tmpdir(), "clockout-store-")));
}

describe("openDay", () => {
  it("builds the day from fresh activity and saves it with dates intact", async () => {
    const s = await store();
    const { stored, kept } = await openDay(FIXTURE_DATE, config, s, { ctx: ctx(claudeDir) });
    expect(kept).toBe(false);
    expect(stored.day.blocks.length).toBeGreaterThan(0);
    const loaded = await s.load(FIXTURE_DATE);
    expect(loaded?.day.blocks[0]?.start).toBeInstanceOf(Date);
    expect(loaded?.day).toEqual(stored.day);
  });

  it("keeps Claude Code evidence after the logs are cleaned up", async () => {
    const s = await store();
    const first = await openDay(FIXTURE_DATE, config, s, { ctx: ctx(claudeDir) });
    const again = await openDay(FIXTURE_DATE, config, s, { ctx: ctx("/nonexistent") });
    expect(again.stored.day.blocks).toEqual(first.stored.day.blocks);
  });

  it("keeps a session's repo after its folder is deleted, so the project doesn't change", async () => {
    const s = await store();
    const first = await openDay(FIXTURE_DATE, config, s, { ctx: ctx(claudeDir) });
    const gone = { ...ctx(claudeDir), resolveRepo: async () => undefined };
    const again = await openDay(FIXTURE_DATE, config, s, { ctx: gone, refresh: true });
    const projects = (d: typeof first) => d.stored.day.blocks.map((b) => b.project);
    expect(projects(again)).toEqual(projects(first));
  });

  it("knows which sessions T3 Code runs as one thread, and names the ones without a title", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "clockout-t3-"));
    await plantT3(join(homeDir, ".t3"), [
      { id: "T", title: "Ship 2.4", sessions: ["named"] },
      { id: "S", title: "Check the changelog", sessions: ["untitled"], parent: "T" },
    ]);
    const prompt = (sessionId: string | undefined, title?: string): Activity => ({
      source: "claude-code",
      kind: "prompt",
      actor: "human",
      start: new Date("2026-10-16T05:00:00Z"),
      ...(sessionId ? { sessionId } : {}),
      ...(title ? { title } : {}),
    });
    const found = [
      prompt("named", "Own title"),
      prompt("untitled"),
      prompt("alone"),
      prompt(undefined),
    ];
    const fake: Source = {
      id: "claude-code",
      name: "fake",
      detect: async () => null,
      async *collect() {
        yield* found;
      },
    };
    const only = fixtureConfig({ sources: [{ type: "claude-code" }] });
    const { stored, warnings } = await openDay(FIXTURE_DATE, only, await store(), {
      ctx: { homeDir, env: {} },
      sources: () => fake,
    });
    expect(warnings).toEqual([]);
    expect(stored.activities).toEqual([
      { ...found[0], thread: "T" },
      { ...found[1], thread: "T", subthread: true, title: "Check the changelog" },
      found[2],
      found[3],
    ]);
  });

  it("warns, and logs why, when T3 Code's threads can't be read", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "clockout-t3-"));
    await mkdir(join(homeDir, ".t3", "userdata"), { recursive: true });
    await writeFile(join(homeDir, ".t3/userdata/statev2.sqlite"), "not a database ".repeat(99));
    const logged: string[] = [];
    const { stored, warnings } = await openDay(FIXTURE_DATE, config, await store(), {
      ctx: { ...ctx(claudeDir), homeDir },
      log: (where) => logged.push(where),
    });
    expect(warnings.filter((w) => w.startsWith("T3 Code: couldn't read"))).toHaveLength(1);
    expect(logged).toContain("T3 Code threads");
    expect(stored.day.blocks.length).toBeGreaterThan(0);

    // With nowhere to log it, the day is the same.
    const unlogged = await openDay(FIXTURE_DATE, config, await store(), {
      ctx: { ...ctx(claudeDir), homeDir },
    });
    expect(unlogged.stored.day).toEqual(stored.day);
    expect(unlogged.warnings).toEqual(warnings);

    // A day without agent sessions has no use for them, so it doesn't look.
    const quiet = await openDay("2026-10-10", config, await store(), {
      ctx: { ...ctx(claudeDir), homeDir },
    });
    expect(quiet.warnings.filter((w) => w.startsWith("T3 Code"))).toEqual([]);
  });

  it("drops a source's evidence once you turn it off", async () => {
    const s = await store();
    const first = await openDay(FIXTURE_DATE, config, s, { ctx: ctx(claudeDir) });
    expect(first.stored.activities.some((a) => a.source === "claude-code")).toBe(true);
    const off = fixtureConfig({ sources: [] });
    const again = await openDay(FIXTURE_DATE, off, s, { ctx: ctx(claudeDir), refresh: true });
    expect(again.stored.activities).toEqual([]);
    expect(again.stored.day.blocks.filter((b) => b.kind === "work")).toEqual([]);
  });

  it("shows the corrected day instead of rebuilding it, unless asked to refresh", async () => {
    const s = await store();
    const { stored } = await openDay(FIXTURE_DATE, config, s, { ctx: ctx(claudeDir) });
    const edited = { ...stored, day: { ...stored.day, blocks: stored.day.blocks.slice(1) } };
    edited.edits = [{ at: new Date().toISOString(), ops: [{ op: "delete", id: "b1" }] }];
    await s.save(edited);
    expect((await openDay(FIXTURE_DATE, config, s, { ctx: ctx(claudeDir) })).kept).toBe(true);
    const refreshed = await openDay(FIXTURE_DATE, config, s, {
      ctx: ctx(claudeDir),
      refresh: true,
    });
    expect(refreshed.stored.day.blocks).toHaveLength(stored.day.blocks.length);
    expect(refreshed.stored.edits).toEqual([]);
  });

  it("doesn't overwrite a correction made while the day was being collected", async () => {
    const s = await store();
    const { stored } = await openDay(FIXTURE_DATE, config, s, { ctx: ctx(claudeDir) });
    const corrected = {
      ...stored,
      edits: [{ at: new Date().toISOString(), ops: [{ op: "delete" as const, id: "b1" }] }],
    };
    // The review screen saves a correction in the middle of the refresh.
    const during = {
      ...ctx(claudeDir),
      resolveRepo: async () => {
        await s.save(corrected);
        return "acme/api";
      },
    };
    const result = await openDay(FIXTURE_DATE, config, s, { ctx: during, refresh: true });
    expect(result.kept).toBe(true);
    expect(result.stored.edits).toHaveLength(1);
    expect((await s.load(FIXTURE_DATE))?.edits).toHaveLength(1);
  });

  it("reports a failing source and builds the day from the rest", async () => {
    const s = await store();
    const broken = fixtureConfig({
      sources: [
        { type: "claude-code" },
        { type: "calendar", method: "ics", url: "https://127.0.0.1:9/x.ics" },
      ],
    });
    const { warnings, stored } = await openDay(FIXTURE_DATE, broken, s, { ctx: ctx(claudeDir) });
    expect(warnings).toEqual([
      expect.stringMatching(/^Calendar: couldn't reach the calendar feed/),
    ]);
    expect(warnings[0]).not.toContain("127.0.0.1");
    expect(stored.day.blocks.length).toBeGreaterThan(0);
  });
});

describe("corrections and new activity", () => {
  const prompt = (hhmm: string, title: string) => ({
    source: "fake",
    kind: "prompt" as const,
    actor: "human" as const,
    start: new Date(`${FIXTURE_DATE}T${hhmm}:00+05:30`),
    repo: "acme/api",
    sessionId: title,
    title,
  });
  const fakeConfig = fixtureConfig({ sources: [{ type: "claude-code" }] });
  let feed = [prompt("10:00", "Morning")];
  const sources = () => ({
    id: "claude-code",
    name: "fake",
    detect: async () => null,
    async *collect() {
      yield* feed;
    },
  });

  it("replays your corrections on top of new activity", async () => {
    const s = await store();
    feed = [prompt("10:00", "Morning")];
    const first = await openDay(FIXTURE_DATE, fakeConfig, s, { sources });
    const { commitEdits } = await import("../../src/corrections");
    await commitEdits(
      first.stored,
      [{ op: "update", id: "b1", summary: "Fix login" }],
      fakeConfig,
      s,
    );

    feed = [prompt("10:00", "Morning"), prompt("16:00", "Afternoon")];
    const later = await openDay(FIXTURE_DATE, fakeConfig, s, { sources });
    expect(later.kept).toBe(true);
    expect(later.stored.day.blocks.map((b) => b.summary)).toEqual(["Fix login", "Afternoon"]);
    expect(later.stored.edits).toHaveLength(1);
  });

  it("keeps your corrected day and warns when new activity would shift the blocks", async () => {
    const s = await store();
    feed = [prompt("10:00", "Morning")];
    const first = await openDay(FIXTURE_DATE, fakeConfig, s, { sources });
    const { commitEdits } = await import("../../src/corrections");
    await commitEdits(
      first.stored,
      [{ op: "update", id: "b1", summary: "Fix login" }],
      fakeConfig,
      s,
    );

    feed = [prompt("08:00", "Early"), prompt("10:00", "Morning")];
    const later = await openDay(FIXTURE_DATE, fakeConfig, s, { sources });
    expect(later.stored.day.blocks.map((b) => b.summary)).toEqual(["Fix login"]);
    expect(later.warnings.join(" ")).toMatch(/can't be merged under your corrections/);
    expect(later.stale).toBe(true);

    const rebuilt = await openDay(FIXTURE_DATE, fakeConfig, s, { sources, refresh: true });
    expect(rebuilt.stale).toBeFalsy();
    expect(rebuilt.stored.edits).toEqual([]);
    expect(rebuilt.stored.day.blocks.map((b) => b.summary)).toEqual(["Early", "Morning"]);
  });
});
