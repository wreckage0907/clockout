import { describe, expect, it } from "vitest";
import { heuristicSummary, workBranch } from "../../src/core/summarize";
import type { Activity } from "../../src/core/types";

const act = (kind: Activity["kind"], extra: Partial<Activity> = {}): Activity => ({
  source: "test",
  kind,
  actor: "human",
  start: new Date("2026-10-20T05:00:00Z"),
  ...extra,
});
const describeWork = (...evidence: Activity[]) =>
  heuristicSummary({ kind: "work", project: "acme/api", evidence });
const pr = (n: number) => act("pr", { title: `Pull ${n}`, refs: [`pr:acme/api#${n}`] });

describe("a description without AI", () => {
  it("is the title you typed under most, with the pull requests that came out of it", () => {
    const typed = (title: string, extra = {}) => act("prompt", { title, ...extra });
    expect(describeWork(typed("Plan"), typed("Fix login"), typed("Fix login"), pr(7))).toBe(
      "Fix login (PR #7)",
    );
    const sub = typed("Review it", { subthread: true });
    expect(describeWork(sub, sub, typed("Fix login"))).toBe("Fix login");
    expect(describeWork(pr(7), pr(8), pr(7))).toBe("Pull 7 (PR #7, #8)");
    expect(describeWork(typed("Fix login"), act("pr", { title: "No number" }))).toBe("Fix login");
  });

  it("is the issue or pull request you wrote on when that's all there is", () => {
    const about = (ref: string) => ({ title: "Users log out", refs: [ref] });
    expect(describeWork(act("issue", about("issue:acme/api#90")))).toBe(
      "Open issue Users log out (#90)",
    );
    expect(describeWork(act("comment", about("issue:acme/api#90")))).toBe(
      "Discuss Users log out (#90)",
    );
    expect(describeWork(act("comment", about("pr:acme/api#7")))).toBe(
      "Discuss Users log out (PR #7)",
    );
    expect(describeWork(act("comment", { title: "Users log out" }))).toBe("Discuss Users log out");
  });

  it("is the branch when nothing has a title, with its ticket, and else the project", () => {
    const on = (branch: string) => act("prompt", { branch });
    expect(describeWork(on("feat/login_rate-limit"))).toBe("Add login rate limit");
    expect(describeWork(on("fix/AUTH-12-refresh"))).toBe("Fix AUTH 12 refresh (AUTH-12)");
    expect(describeWork(on("fix/AUTH-12-refresh"), act("pr", { refs: ["pr:acme/api#7"] }))).toBe(
      "Fix AUTH 12 refresh (PR #7)",
    );
    expect(describeWork(on("develop"))).toBe("Work on acme/api");
    expect(describeWork(on("develop"), act("comment"))).toBe("Work on acme/api");
  });
});

it("a branch everyone shares says nothing about the work", () => {
  for (const b of ["main", "master", "develop", "development", "dev", "trunk", "HEAD", undefined])
    expect(workBranch(b)).toBeUndefined();
  expect(workBranch("fix/main-menu")).toBe("fix/main-menu");
});
