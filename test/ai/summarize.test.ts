import { describe, expect, it } from "vitest";
import { blockSignature, summarizeDay } from "../../src/ai/summarize";
import type { CompleteRequest, LlmBackend } from "../../src/ai/types";
import { buildDay } from "../../src/core/blocks";
import type { Activity, Block } from "../../src/core/types";
import { FIXTURE_DATE, fixtureActivities, fixtureConfig } from "../helpers/fixture-day";

function backend(reply: (ids: string[]) => { id: string; summary: string }[]) {
  const prompts: unknown[] = [];
  const b: LlmBackend = {
    id: "fake",
    label: "fake",
    async complete<T>(req: CompleteRequest<T>) {
      const input = JSON.parse(req.prompt) as { id: string }[];
      prompts.push(input);
      return req.schema.parse({ summaries: reply(input.map((x) => x.id)) });
    },
  };
  return { b, prompts };
}

describe("summarizeDay", async () => {
  const day = buildDay(FIXTURE_DATE, await fixtureActivities(), fixtureConfig());

  it("asks only about work and review blocks, sending titles and PRs but no prompt text", async () => {
    const { b, prompts } = backend((ids) => ids.map((id) => ({ id, summary: `Did ${id}.` })));
    const result = await summarizeDay(day, b, {});
    expect([...result.keys()]).toEqual(["b2", "b3", "b5", "b8"]);
    expect(result.get("b2")).toBe("Did b2"); // trailing period dropped
    expect(prompts[0]).toContainEqual(
      expect.objectContaining({
        id: "b2",
        sessions: ["Fix auth token refresh"],
        openedPrs: ["#87 Fix auth token refresh race"],
        branches: ["fix/auth-refresh"],
      }),
    );
    expect(JSON.stringify(prompts)).not.toContain("refresh tokens expire early"); // a prompt's text
  });

  it("asks once about a piece of work, with the evidence of all its stretches", async () => {
    const stretch = (id: string, hour: number, evidence: Partial<Activity>): Block => {
      const start = new Date(Date.UTC(2026, 9, 16, hour));
      return {
        id,
        kind: "work",
        start,
        end: new Date(start.getTime() + 3_600_000),
        project: "acme/api",
        task: "Development",
        summary: "Fix login",
        billable: true,
        confirmed: true,
        evidence: [{ source: "x", kind: "prompt", actor: "human", start, ...evidence }],
      };
    };
    const blocks = [
      stretch("b1", 5, { title: "Fix login" }),
      { ...stretch("b2", 6, { title: "Release notes" }), summary: "Release notes" },
      stretch("b3", 7, { title: "Review it", subthread: true }),
      stretch("b4", 8, { kind: "pr", title: "Limit logins", refs: ["pr:acme/api#7"] }),
    ];
    const { b, prompts } = backend((ids) => ids.map((id) => ({ id, summary: `Did ${id}` })));
    const cache: Record<string, string> = {};
    const result = await summarizeDay({ ...day, blocks }, b, cache);
    expect(prompts[0]).toEqual([
      expect.objectContaining({
        id: "b1",
        sessions: ["Fix login", "Review it"],
        openedPrs: ["#7 Limit logins"],
      }),
      expect.objectContaining({ id: "b2", sessions: ["Release notes"] }),
    ]);
    const all = { b1: "Did b1", b2: "Did b2", b3: "Did b1", b4: "Did b1" };
    expect(Object.fromEntries(result)).toEqual(all);
    // The second time it's all remembered, for every stretch.
    const again = await summarizeDay({ ...day, blocks }, b, cache);
    expect(Object.fromEntries(again)).toEqual(all);
    expect(prompts).toHaveLength(1);
  });

  it("asks about two pieces of work with the same name apart, and once when nothing tells them apart", async () => {
    const start = (hour: number) => new Date(Date.UTC(2026, 9, 16, hour));
    const session = (hour: number, sessionId: string, branch: string): Activity => ({
      source: "claude-code",
      kind: "prompt",
      actor: "human",
      start: start(hour),
      repo: "acme/api",
      title: "Fix tests",
      sessionId,
      branch,
    });
    const acts = [
      session(5, "a", "fix/login-tests"),
      session(7, "b", "fix/csv-tests"),
      session(9, "a", "fix/login-tests"),
      session(11, "c", "fix/csv-tests"),
    ];
    const { b, prompts } = backend((ids) => ids.map((id) => ({ id, summary: `Did ${id}` })));
    const result = await summarizeDay(buildDay("2026-10-16", acts, fixtureConfig()), b, {});
    expect(prompts[0]).toEqual([
      expect.objectContaining({ id: "b1", branches: ["fix/login-tests"] }),
      expect.objectContaining({ id: "b2", branches: ["fix/csv-tests"] }),
    ]);
    const all = { b1: "Did b1", b2: "Did b2", b3: "Did b1", b4: "Did b2" };
    expect(Object.fromEntries(result)).toEqual(all);
  });

  it("keeps the title when the answer is only punctuation", async () => {
    const { b } = backend((ids) => ids.map((id) => ({ id, summary: "." })));
    const cache: Record<string, string> = {};
    expect((await summarizeDay(day, b, cache)).size).toBe(0);
    expect(cache).toEqual({});
  });

  it("says what you did on GitHub, and ignores an answer about something it wasn't asked", async () => {
    const start = new Date("2026-10-16T05:00:00Z");
    const on = (kind: Activity["kind"], ref: string, title?: string): Activity => ({
      source: "github",
      kind,
      actor: "human",
      start,
      refs: [ref],
      ...(title ? { title } : {}),
    });
    const block = (id: string, kind: Block["kind"], evidence: Activity[]): Block => ({
      id,
      kind,
      start,
      end: new Date("2026-10-16T06:00:00Z"),
      project: "acme/api",
      task: kind,
      summary: id,
      billable: true,
      confirmed: true,
      evidence,
    });
    const blocks = [
      block("b1", "work", [
        on("pr", "pr:acme/api#7"),
        on("issue", "issue:acme/api#90", "Users log out"),
        on("comment", "issue:acme/api#91", "Slow start"),
        on("comment", "issue:acme/api#92"),
      ]),
      block("b2", "review", [
        on("review", "pr:acme/api#8", "Limit logins"),
        on("review_comment", "pr:acme/api#9"),
      ]),
    ];
    const { b, prompts } = backend((ids) =>
      [...ids, "b7"].map((id) => ({ id, summary: `Did ${id}` })),
    );
    const result = await summarizeDay({ ...day, blocks }, b, {});
    const shared = { project: "acme/api", sessions: [], branches: [] };
    expect(prompts[0]).toEqual([
      {
        ...shared,
        id: "b1",
        kind: "work",
        openedPrs: ["#7"],
        reviewedPrs: [],
        discussed: ["opened Users log out", "commented on Slow start", "commented on"],
      },
      {
        ...shared,
        id: "b2",
        kind: "review",
        openedPrs: [],
        reviewedPrs: ["#8 Limit logins", "#9"],
      },
    ]);
    expect([...result.keys()]).toEqual(["b1", "b2"]);
  });

  it("never offers a shared branch as evidence, and doesn't ask when there's nothing else", async () => {
    const on = (branch: string, title?: string): Block => ({
      id: `${branch}-${title ?? ""}`,
      kind: "work",
      start: new Date("2026-10-16T05:00:00Z"),
      end: new Date("2026-10-16T06:00:00Z"),
      project: "acme/api",
      task: "Development",
      summary: `${branch} ${title ?? ""}`,
      billable: true,
      confirmed: true,
      evidence: [
        {
          source: "claude-code",
          kind: "prompt",
          actor: "human",
          start: new Date("2026-10-16T05:00:00Z"),
          branch,
          ...(title ? { title } : {}),
        },
      ],
    });
    const { b, prompts } = backend((ids) => ids.map((id) => ({ id, summary: "Did it" })));
    const blocks = [on("develop", "Fix login"), on("develop"), on("HEAD"), on("fix/login")];
    const result = await summarizeDay({ ...day, blocks }, b, {});
    expect(prompts[0]).toEqual([
      expect.objectContaining({ sessions: ["Fix login"], branches: [] }),
      expect.objectContaining({ sessions: [], branches: ["fix/login"] }),
    ]);
    expect([...result.keys()]).toEqual(["develop-Fix login", "fix/login-"]);
  });

  it("keeps a description that looks like it holds a token off the timesheet", async () => {
    const { b } = backend((ids) =>
      ids.map((id) => ({
        id,
        summary: id === "b2" ? "Use ghp_abcdefghijklmnopqrstuvwxyz0123" : id,
      })),
    );
    const result = await summarizeDay(day, b, {});
    expect(result.has("b2")).toBe(false);
    expect(result.get("b3")).toBe("b3");
  });

  it("reuses cached summaries and only asks about new blocks", async () => {
    const b2 = day.blocks.find((x) => x.id === "b2");
    if (!b2) throw new Error("fixture changed");
    const cache = { [blockSignature(b2)]: "Cached" };
    const { b, prompts } = backend((ids) => ids.map((id) => ({ id, summary: "New" })));
    const result = await summarizeDay(day, b, cache);
    expect(result.get("b2")).toBe("Cached");
    expect((prompts[0] as { id: string }[]).map((x) => x.id)).toEqual(["b3", "b5", "b8"]);
    expect(Object.keys(cache)).toHaveLength(4);
  });

  it("asks once for blocks of the same work, so they share one description", async () => {
    const b2 = day.blocks.find((x) => x.id === "b2");
    if (!b2) throw new Error("fixture changed");
    const again = { ...b2, id: "b99", start: new Date(b2.end.getTime() + 3_600_000) };
    const split = { ...day, blocks: [...day.blocks, again] };
    const { b, prompts } = backend((ids) => ids.map((id) => ({ id, summary: `Did ${id}` })));
    const result = await summarizeDay(split, b, {});
    expect((prompts[0] as { id: string }[]).map((x) => x.id)).not.toContain("b99");
    expect(result.get("b99")).toBe("Did b2");
  });

  it("writes in the style you set, with your own words and examples", async () => {
    const systems: string[] = [];
    const long = "Fixed the auth token refresh race and covered it with tests (PR #87). ".repeat(3);
    const b: LlmBackend = {
      id: "fake",
      label: "fake",
      async complete<T>(req: CompleteRequest<T>) {
        systems.push(req.system ?? "");
        const ids = (JSON.parse(req.prompt) as { id: string }[]).map((x) => x.id);
        return req.schema.parse({ summaries: ids.map((id) => ({ id, summary: long })) });
      },
    };
    const style = {
      format: "past" as const,
      length: "long" as const,
      instructions: "Put the ticket key first",
      examples: ["ABC-12 Fixed the login redirect loop"],
    };
    const result = await summarizeDay(day, b, {}, style);
    expect(result.get("b2")).toBe(long.trim().replace(/\.$/, "")); // longer than a short one may be
    expect(systems[0]).toContain("one or two sentences");
    expect(systems[0]).toContain('past-tense verb ("Fixed"');
    expect(systems[0]).toContain("Put the ticket key first");
    expect(systems[0]).toContain("- ABC-12 Fixed the login redirect loop");

    const { b: short } = backend((ids) => ids.map((id) => ({ id, summary: long })));
    await expect(summarizeDay(day, short, {})).rejects.toThrow();
  });

  it("writes cached descriptions again when the style changes, and only then", () => {
    const b2 = day.blocks.find((x) => x.id === "b2");
    if (!b2) throw new Error("fixture changed");
    const plain = blockSignature(b2);
    expect(blockSignature(b2, { format: "imperative", length: "short" })).toBe(plain);
    expect(blockSignature(b2, { format: "past", length: "short" })).not.toBe(plain);
    expect(
      blockSignature(b2, { format: "imperative", length: "short", instructions: "x" }),
    ).not.toBe(plain);
  });
});
