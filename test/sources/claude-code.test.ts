import { chmod, cp, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { configSchema } from "../../src/config/schema";
import { dayRange } from "../../src/core/time";
import type { Activity } from "../../src/core/types";
import { claudeCode, isHumanPrompt, readSession } from "../../src/sources/claude-code";

const fixtures = new URL("../fixtures/claude", import.meta.url).pathname;
const config = configSchema.parse({
  me: { name: "Dev", emails: ["dev@example.com"], timezone: "Asia/Kolkata" },
});
const repos: Record<string, string> = {
  "/Users/dev/work/acme-api": "acme/api",
  "/Users/dev/code/clockout": "dev-example/clockout",
};
const ctx = {
  config,
  homeDir: "/home/dev",
  env: { CLAUDE_CONFIG_DIR: fixtures },
  resolveRepo: async (cwd: string) => repos[cwd],
};

async function collect(date: string): Promise<Activity[]> {
  const out: Activity[] = [];
  for await (const a of claudeCode.collect(
    dayRange(date, "Asia/Kolkata"),
    { type: "claude-code" },
    ctx,
  )) {
    out.push(a);
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

describe("claude-code source", () => {
  it("turns typed prompts into human activity, with the session's final title and repo", async () => {
    const prompts = (await collect("2026-10-16")).filter((a) => a.kind === "prompt");
    const bySession = (cwd: string) => prompts.filter((a) => a.cwd === cwd);
    const acme = bySession("/Users/dev/work/acme-api");
    const clockout = bySession("/Users/dev/code/clockout");
    expect(acme.map((a) => a.start.toISOString().slice(11, 16))).toEqual([
      ...["04:30", "04:36", "04:44", "04:49", "04:58", "05:05", "05:11", "05:19", "05:24", "05:33"],
      ...["06:00", "06:07", "06:12", "06:20", "06:26", "06:33", "06:38"],
      "18:10", // the midnight-crossing session, 23:40 IST
    ]);
    expect(clockout).toHaveLength(22);
    expect(acme[0]).toMatchObject({
      actor: "human",
      title: "Fix auth token refresh",
      repo: "acme/api",
      branch: "fix/auth-refresh",
    });
    expect(acme[3]?.start.toISOString()).toBe("2026-10-16T04:49:00.000Z"); // list-content prompt
    expect(clockout[0]).toMatchObject({
      title: "Build export command",
      repo: "dev-example/clockout",
    });
  });

  it("groups each run of assistant lines into one agent turn, ignoring subagents", async () => {
    const all = await collect("2026-10-16");
    const turns = all.filter((a) => a.kind === "agent_turn");
    expect(turns).toHaveLength(all.filter((a) => a.kind === "prompt").length);
    expect(turns[0]).toMatchObject({ actor: "agent", start: new Date("2026-10-16T04:30:40Z") });
    expect(turns[0]?.end).toEqual(new Date("2026-10-16T04:32:00Z"));
  });

  it("puts the rest of a midnight-crossing session on the next day", async () => {
    const next = await collect("2026-10-17");
    expect(next.filter((a) => a.kind === "prompt").map((a) => a.start.toISOString())).toEqual([
      "2026-10-16T18:35:00.000Z",
      "2026-10-16T18:55:00.000Z",
    ]);
  });

  it("returns nothing for a day without sessions", async () => {
    expect(await collect("2026-10-10")).toEqual([]);
  });

  it("skips malformed lines and counts them", async () => {
    const file = `${fixtures}/projects/-Users-dev-work-acme-api/1ea2e678-a73c-5250-96a7-904e4e840e42.jsonl`;
    const s = await readSession(file);
    expect(s.skipped).toBe(1);
    expect(s.title).toBe("Fix auth token refresh");
  });
});

describe("isHumanPrompt", () => {
  it.each([
    ["typed text", "Fix the bug", true],
    ["text parts", [{ type: "text", text: "hi" }], true],
    ["text beside something else", [{ type: "image" }, { type: "text", text: "hi" }], true],
    ["tool results", [{ type: "tool_result", content: "ok" }], false],
    ["parts it doesn't know", [null, "text"], false],
    ["local command output", "<local-command-stdout>done</local-command-stdout>", false],
    ["missing content", undefined, false],
  ])("%s", (_, content, expected) => expect(isHumanPrompt(content)).toBe(expected));

  it("says when its folder is missing, instead of showing an empty day", async () => {
    const run = async () => {
      for await (const _ of claudeCode.collect(
        dayRange("2026-10-16", "Asia/Kolkata"),
        { type: "claude-code", projects_dir: "/nowhere/projects" },
        ctx,
      )) {
      }
    };
    await expect(run()).rejects.toThrow("Claude Code: no folder at /nowhere/projects");
  });

  it("skips a session it can't read and keeps the rest", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clockout-claude-"));
    await cp(join(fixtures, "projects"), join(dir, "projects"), { recursive: true });
    const [project] = await readdir(join(dir, "projects"));
    const [file] = (await readdir(join(dir, "projects", project ?? ""))).filter((f) =>
      f.endsWith(".jsonl"),
    );
    const locked = join(dir, "projects", project ?? "", file ?? "");
    await chmod(locked, 0o000);
    const out: Activity[] = [];
    for await (const a of claudeCode.collect(
      dayRange("2026-10-16", "Asia/Kolkata"),
      { type: "claude-code" },
      { ...ctx, env: { CLAUDE_CONFIG_DIR: dir } },
    ))
      out.push(a);
    await chmod(locked, 0o600);
    expect(out.length).toBeGreaterThan(0);
  });

  it("counts only what you sent, not messages Claude Code wrote in your place", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clockout-claude-"));
    const file = join(dir, "s.jsonl");
    const user = (at: string, extra: object) =>
      JSON.stringify({
        type: "user",
        timestamp: `2026-10-16T${at}:00Z`,
        sessionId: "s",
        message: { role: "user", content: "text" },
        ...extra,
      });
    await writeFile(
      file,
      [
        user("05:00", { origin: { kind: "human" }, promptSource: "typed" }),
        user("05:10", { origin: { kind: "task-notification" }, promptSource: "system" }),
        user("05:20", { origin: { kind: "peer" } }),
        user("05:30", { isCompactSummary: true }),
        user("05:40", {}), // older logs don't say who sent it
        user("05:50", { isSidechain: true }), // what an agent asked its subagent
        user("05:55", { isMeta: true }),
        user("05:58", { promptSource: "system" }),
        user("05:58", { message: undefined }),
        user("05:59", { timestamp: "yesterday" }),
      ].join("\n"),
    );
    const { events, skipped } = await readSession(file);
    expect(skipped).toBe(1); // the time it couldn't read
    expect(events.map((e) => `${e.at.toISOString().slice(11, 16)} ${e.kind}`)).toEqual([
      "05:00 prompt",
      "05:10 sent",
      "05:20 sent",
      "05:40 prompt",
      "05:58 sent",
    ]);
  });

  it("doesn't count what T3 Code sent in your place, only what you typed there", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clockout-claude-"));
    const file = join(dir, "s.jsonl");
    const texts = [
      '[T3 Code: the agent in T3 thread "a1" sent this message, not the user.]\n\nReview PR #7',
      'Delegated task "Review PR #7" [completed] in child thread thread:b2 (…b2):\nNo findings.',
      'Delegated task "Review PR #7" [failed] (…b2):\nTimed out.',
      "Update on pull request #7 (https://github.com/acme/api/pull/7), which T3 Code is watching for you:\n- All checks passed",
      "The thread you launched, [Fix login](t3-thread://v2/x/y), ended: completed.",
      "Continue where you left off. Your last turn was cut short, so check first.",
      "Delegated task handling is broken, fix it",
      "Continue where you left off",
    ];
    await writeFile(
      file,
      texts
        .map((text, i) =>
          JSON.stringify({
            type: "user",
            timestamp: `2026-10-16T05:0${i}:00Z`,
            sessionId: "s",
            promptSource: "sdk",
            message: { role: "user", content: i % 2 ? text : [{ type: "text", text }] },
          }),
        )
        .join("\n"),
    );
    const { events } = await readSession(file);
    expect(events.map((e) => `${e.at.toISOString().slice(11, 16)} ${e.kind}`)).toEqual([
      ...["05:00", "05:01", "05:02", "05:03", "05:04", "05:05"].map((t) => `${t} sent`),
      "05:06 prompt",
      "05:07 prompt",
    ]);
  });

  it("believes the log about who wrote a message, whatever it says", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "clockout-claude-")), "s.jsonl");
    const quoted = "Continue where you left off. Your last turn was cut short, so check first.";
    const line = (minute: number, extra: object) =>
      JSON.stringify({
        type: "user",
        timestamp: `2026-10-16T05:0${minute}:00Z`,
        sessionId: "s",
        message: { role: "user", content: quoted },
        ...extra,
      });
    await writeFile(
      file,
      [
        line(0, { origin: { kind: "human" }, promptSource: "typed" }),
        line(1, { origin: { kind: "task-notification" }, promptSource: "system" }),
        line(2, { origin: { kind: "human" }, promptSource: "system" }),
        line(3, { isCompactSummary: true }), // the same turn goes on
        line(4, { promptSource: "sdk" }), // doesn't say, so its words do
        line(5, { promptSource: "sdk", message: { content: "Fix it" } }),
        line(6, { type: "progress" }), // neither side's message
      ].join("\n"),
    );
    const { events } = await readSession(file);
    expect(events.map((e) => `${e.at.toISOString().slice(15, 16)} ${e.kind}`)).toEqual([
      "0 prompt",
      "1 sent",
      "2 sent",
      "4 sent",
      "5 prompt",
    ]);
  });

  it("reports each pull request the session linked, once a day, from when it first came up", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clockout-claude-"));
    await mkdir(join(dir, "projects", "p"), { recursive: true });
    const link = (timestamp: string, prNumber?: number, prRepository = "acme/api") =>
      JSON.stringify({ type: "pr-link", sessionId: "s", prNumber, prRepository, timestamp });
    await writeFile(
      join(dir, "projects", "p", "s.jsonl"),
      [
        JSON.stringify({
          type: "user",
          sessionId: "s",
          timestamp: "2026-10-15T05:00:00Z",
          message: { content: "hi" },
        }),
        link("2026-10-15T05:00:00Z", 7), // the day before
        link("2026-10-16T05:10:00Z", 7),
        link("2026-10-16T05:20:00Z", 7),
        link("2026-10-16T05:30:00Z", 7, "acme/web"),
        link("2026-10-16T05:40:00Z"), // no number
        link("2026-10-16T05:50:00Z", 8, ""),
        link("2026-10-17T05:00:00Z", 9), // the day after
      ].join("\n"),
    );
    const out: Activity[] = [];
    for await (const a of claudeCode.collect(
      dayRange("2026-10-16", "Asia/Kolkata"),
      { type: "claude-code" },
      { ...ctx, env: { CLAUDE_CONFIG_DIR: dir } },
    ))
      out.push(a);
    const base = { source: "claude-code", kind: "pr_link", actor: "agent", sessionId: "s" };
    expect(out).toEqual([
      { ...base, start: new Date("2026-10-16T05:10:00Z"), refs: ["pr:acme/api#7"] },
      { ...base, start: new Date("2026-10-16T05:30:00Z"), refs: ["pr:acme/web#7"] },
    ]);
  });

  it("takes the name you or your app gave a session over Claude Code's own", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clockout-claude-"));
    const titleOf = async (...lines: object[]) => {
      const file = join(dir, "s.jsonl");
      await writeFile(file, lines.map((l) => JSON.stringify(l)).join("\n"));
      return (await readSession(file)).title;
    };
    const ai = { type: "ai-title", aiTitle: "Fix login" };
    const named = (customTitle: string) => ({ type: "custom-title", customTitle });
    expect(await titleOf(named("fix the login page wh..."), named("Login rate limit"))).toBe(
      "Login rate limit",
    );
    expect(await titleOf(named("Login rate limit"), ai)).toBe("Login rate limit");
    expect(await titleOf(ai, named(""))).toBe("Fix login");
  });
});
