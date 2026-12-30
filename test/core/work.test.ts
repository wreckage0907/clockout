import { describe, expect, it } from "vitest";
import { buildDay } from "../../src/core/blocks";
import { atLocalTime, localTime } from "../../src/core/time";
import { timesheetRows } from "../../src/core/timesheet";
import type { Activity, Day } from "../../src/core/types";
import { fixtureConfig } from "../helpers/fixture-day";

const TZ = "Asia/Kolkata";
const D = "2026-10-20";
const at = (hhmm: string) => atLocalTime(D, hhmm, TZ);
const config = fixtureConfig();

/** A prompt in a session; `extra` may put the session in a thread. */
function prompt(hhmm: string, sessionId: string, extra: Partial<Activity> = {}): Activity {
  return {
    source: "claude-code",
    kind: "prompt",
    actor: "human",
    start: at(hhmm),
    repo: "acme/api",
    branch: "develop",
    sessionId,
    title: `Session ${sessionId}`,
    ...extra,
  };
}

function turn(from: string, to: string, sessionId: string, extra: Partial<Activity> = {}) {
  return prompt(from, sessionId, { kind: "agent_turn", actor: "agent", end: at(to), ...extra });
}

const link = (hhmm: string, sessionId: string, n: number, extra: Partial<Activity> = {}) =>
  ({
    source: "claude-code",
    kind: "pr_link",
    actor: "agent",
    start: at(hhmm),
    sessionId,
    refs: [`pr:acme/api#${n}`],
    ...extra,
  }) satisfies Activity;

function github(
  kind: Activity["kind"],
  hhmm: string,
  n: number,
  extra: Partial<Activity> = {},
): Activity {
  return {
    source: "github",
    kind,
    actor: "human",
    start: at(hhmm),
    repo: "acme/api",
    title: `Pull ${n}`,
    branch: `feat/pr-${n}-work`,
    refs: [`pr:acme/api#${n}`],
    ...extra,
  };
}

const day = (...acts: Activity[]) => buildDay(D, acts, config);
const rows = (d: Day) => timesheetRows(d, config).map((r) => `${r.task}: ${r.description}`);
const blocks = (d: Day) =>
  d.blocks.map((b) => `${localTime(b.start, TZ)}-${localTime(b.end, TZ)} ${b.summary}`);

describe("a conversation is one piece of work", () => {
  it("whatever branch it was on", () => {
    const d = day(
      prompt("10:00", "a", { title: "Fix login" }),
      prompt("10:10", "a", { title: "Fix login", branch: "fix/login" }),
      prompt("10:20", "a", { title: "Fix login", branch: "HEAD" }),
    );
    expect(blocks(d)).toEqual(["10:00-10:25 Fix login"]);
  });

  it("and two of them on one branch are two, even switching back and forth", () => {
    const onBranch = { branch: "fix/login" };
    const d = day(
      prompt("10:00", "a", onBranch),
      prompt("10:10", "b", onBranch),
      prompt("10:20", "a", onBranch),
      prompt("10:30", "b", onBranch),
    );
    expect(blocks(d)).toEqual([
      "10:00-10:10 Session a",
      "10:10-10:20 Session b",
      "10:20-10:25 Session a", // five minutes past the last thing you typed in it
      "10:25-10:35 Session b",
    ]);
    expect(rows(d)).toEqual(["Development: Session a", "Development: Session b"]);
  });

  it("with the sessions of a thread and its subthreads in it, named after the thread", () => {
    const sub = { thread: "T", subthread: true };
    const d = day(
      prompt("10:00", "a", { thread: "T", title: "Fix login" }),
      prompt("10:10", "b", { ...sub, title: "Review it", source: "opencode", branch: undefined }),
      prompt("10:15", "b", { ...sub, title: "Review it", source: "opencode", branch: undefined }),
      prompt("10:20", "c", { ...sub, title: "Load test", source: "codex", branch: "feat/x" }),
      prompt("15:00", "b", { ...sub, title: "Review it", source: "opencode", branch: undefined }),
      prompt("16:00", "z", { thread: "U", title: "Release notes" }),
    );
    expect(blocks(d)).toEqual([
      "10:00-10:25 Fix login",
      "15:00-15:05 Fix login",
      "16:00-16:05 Release notes",
    ]);
  });

  it("named after a subthread only when that's all you typed in", () => {
    const d = day(
      turn("09:00", "09:30", "a", { thread: "T", title: "Fix login" }),
      prompt("10:00", "b", { thread: "T", subthread: true, title: "Review it" }),
    );
    expect(blocks(d)).toEqual(["10:00-10:05 Review it"]);
  });

  it("but a row for each project it worked in", () => {
    const d = day(prompt("10:00", "a"), prompt("10:10", "a", { repo: "acme/web" }));
    expect(d.blocks.map((b) => b.project)).toEqual(["acme/api", "acme/web"]);
  });

  it("in the order you worked, whatever order the sources report in", () => {
    const [first, second, third] = [
      prompt("10:00", "a"),
      prompt("10:10", "b"),
      prompt("10:20", "a"),
    ];
    expect(blocks(day(third, second, first))).toEqual([
      "10:00-10:10 Session a",
      "10:10-10:15 Session b",
      "10:15-10:25 Session a",
    ]);
  });

  it("even in a folder without git, where there's no branch", () => {
    const d = day(prompt("10:00", "a"), prompt("10:10", "b", { branch: undefined }));
    expect(rows(d)).toEqual(["Development: Session a", "Development: Session b"]);
  });

  it("and ends with the day, when it's switching back and forth past midnight", () => {
    // The second leaves off exactly at midnight.
    for (const then of ["23:59", "23:55"]) {
      const d = day(
        prompt("23:50", "a"),
        turn("23:51", "23:59", "a", { end: new Date(at("23:51").getTime() + 15 * 60_000) }),
        prompt(then, "b"),
      );
      expect(blocks(d)).toEqual([`23:50-${then} Session a`, `${then}-00:00 Session b`]);
    }
  });

  it("counting an agent's reply to you, not to a message an app sent it", () => {
    const later = turn("10:10", "10:14", "a", { unprompted: true });
    expect(blocks(day(prompt("10:00", "a"), later))).toEqual(["10:00-10:05 Session a"]);
    const replied = turn("10:01", "10:03", "a");
    expect(blocks(day(prompt("10:00", "a"), replied, later))).toEqual(["10:00-10:08 Session a"]);
  });

  it("showing only its own agents' turns as evidence", () => {
    const d = day(
      prompt("10:00", "a", { thread: "T" }),
      turn("10:00", "10:04", "a", { thread: "T" }),
      turn("10:02", "10:04", "b", { thread: "T", subthread: true }),
      turn("10:03", "10:04", "c"),
      turn("10:04", "10:05", "a", { thread: "T", repo: "acme/web" }),
      turn("10:09", "10:10", "a", { thread: "T" }), // just as the block ends
      turn("11:00", "11:10", "a", { thread: "T" }),
      prompt("13:00", "a", { thread: "T" }),
    );
    expect(blocks(d)).toEqual(["10:00-10:09 Session a", "13:00-13:05 Session a"]);
    expect(d.blocks[1]?.evidence.map((e) => e.kind)).toEqual(["prompt"]);
    expect(d.blocks[0]?.evidence.map((e) => `${e.kind} ${e.sessionId}`)).toEqual([
      "prompt a",
      "agent_turn a",
      "agent_turn b",
    ]);
  });
});

describe("a pull request belongs to one conversation", () => {
  it("the first to link it, not a later one that also touched it", () => {
    const d = day(
      prompt("10:00", "a"),
      link("10:05", "a", 7),
      github("pr", "10:05", 7),
      prompt("11:00", "b"),
      link("11:01", "b", 7),
    );
    expect(rows(d)).toEqual(["Development: Session a (PR #7)", "Development: Session b"]);
    // The order the sources report in doesn't matter.
    const reversed = day(
      link("11:01", "b", 7),
      prompt("11:00", "b"),
      github("pr", "10:05", 7),
      link("10:05", "a", 7),
      prompt("10:00", "a"),
    );
    expect(rows(reversed)).toEqual(rows(d));
  });

  it("the one that linked it, not another that was last on its branch", () => {
    const on = { branch: "feat/pr-7-work" };
    const d = day(
      prompt("10:00", "a", on),
      link("10:05", "a", 7),
      prompt("10:08", "b", on),
      github("pr", "10:20", 7, { refs: ["author:sam-example", "pr:acme/api#7"] }),
    );
    expect(rows(d)).toEqual(["Development: Session a (PR #7)", "Development: Session b"]);
  });

  it("the one you opened afterwards, when you opened the pull request first", () => {
    const on = { branch: "feat/pr-7-work" };
    const d = day(
      github("pr", "10:00", 7),
      prompt("11:00", "a", on),
      github("comment", "11:03", 7),
      prompt("11:10", "a", on),
    );
    expect(rows(d)).toEqual(["Development: Session a (PR #7)"]);
  });

  it("the thread's, when a subthread opened it", () => {
    const d = day(
      prompt("10:00", "a", { thread: "T", title: "Fix login" }),
      link("10:05", "b", 7, { thread: "T", subthread: true }),
      github("pr", "10:05", 7),
    );
    expect(rows(d)).toEqual(["Development: Fix login (PR #7)"]);
  });

  it("naming each one it opened, once", () => {
    const d = day(
      prompt("10:00", "a"),
      link("10:05", "a", 7),
      github("pr", "10:05", 7),
      link("10:09", "a", 8),
      github("pr", "10:09", 8),
      prompt("14:00", "a"),
    );
    expect(rows(d)).toEqual(["Development: Session a (PR #7, #8)"]);
    expect(d.blocks).toHaveLength(2);
  });

  it("without a link, the one last on its branch in that project", () => {
    const on = (branch: string, repo = "acme/api") => ({ branch, repo });
    const d = day(
      prompt("09:40", "early", on("fix/login")),
      prompt("10:00", "a", on("fix/login")),
      prompt("10:06", "b", on("fix/other")),
      prompt("10:12", "c", on("fix/login", "acme/web")),
      github("pr", "10:20", 7, { branch: "fix/login" }),
      prompt("10:40", "late", on("fix/login")),
    );
    // Being on its branch too doesn't draw the others in, nor together.
    expect(rows(d)).toEqual([
      "Development: Session early",
      "Development: Session a (PR #7)",
      "Development: Session b",
      "Development: Session c",
      "Development: Session late",
    ]);
  });

  it("nobody's, when only a shared branch connects them", () => {
    const d = day(prompt("10:00", "a"), github("pr", "10:30", 7, { branch: "develop" }));
    expect(rows(d)).toEqual(["Development: Session a", "Development: Pull 7 (PR #7)"]);
  });

  it("with what you say on it later, on its own or in the conversation", () => {
    const comment = github("comment", "15:00", 7);
    const linked = day(prompt("10:00", "a"), link("10:05", "a", 7), comment);
    expect(rows(linked)).toEqual(["Development: Session a"]);
    expect(linked.blocks).toHaveLength(2);
    const alone = day(github("pr", "14:00", 7), comment);
    expect(rows(alone)).toEqual(["Development: Pull 7 (PR #7)"]);
  });

  it("and it's still work when you answer comments on it", () => {
    const d = day(github("pr", "14:00", 7), github("review_comment", "15:00", 7));
    expect(d.blocks.map((b) => b.kind)).toEqual(["work", "work"]);
    expect(rows(d)).toEqual(["Development: Pull 7 (PR #7)"]);
    const from = day(
      prompt("10:00", "a", { branch: "feat/pr-7-work" }),
      github("pr", "10:05", 7),
      github("review_comment", "10:20", 7),
      github("review", "15:00", 7),
    );
    expect(blocks(from)).toEqual([
      "10:00-10:25 Session a (PR #7)",
      "14:45-15:05 Session a (PR #7)",
    ]);
  });

  it("the one in its own repo, when another in the project has a branch of that name", () => {
    const both = fixtureConfig({
      projects: ["acme/api", "acme/cli"].map((repo) => ({ name: "Shop", match: { repo } })),
    });
    const on = { branch: "fix/tests" };
    const acts = [
      prompt("10:00", "cli", { ...on, repo: "acme/cli" }),
      prompt("10:30", "api", on),
      github("pr", "10:40", 7, { ...on, repo: "acme/cli", refs: ["pr:acme/cli#7"] }),
    ];
    expect(rows(buildDay(D, acts, both))).toEqual([
      "Development: Session cli (PR #7)",
      "Development: Session api",
    ]);
  });

  it("still named when its moment went to something else", () => {
    const meeting: Activity = {
      ...github("meeting", "10:10", 0),
      title: "Sync",
      end: at("10:40"),
      attendance: "accepted",
      refs: ["event:1"],
      project: "Meetings",
    };
    const acts = [prompt("10:00", "a"), prompt("10:45", "a"), prompt("16:00", "a")];
    const d = day(...acts, link("10:12", "a", 7), github("pr", "10:12", 7), meeting);
    expect(rows(d)).toEqual(["Development: Session a (PR #7)", "Meetings: Sync"]);
    // Kept with the nearest stretch: 10:00-10:10, two minutes away.
    const kinds = d.blocks.map((b) => b.evidence.map((e) => e.kind).join());
    expect(kinds).toEqual(["prompt,pr", "meeting", "prompt", "prompt"]);
    const later = day(...acts, link("10:42", "a", 7), github("pr", "10:38", 7), meeting);
    expect(later.blocks.map((b) => b.evidence.map((e) => e.kind).join())).toEqual([
      "prompt",
      "meeting",
      "pr,prompt",
      "prompt",
    ]);
  });
});

it("a pull request opened as a meeting ran up to midnight is still on the day", () => {
  const meeting: Activity = {
    ...github("meeting", "23:30", 0),
    title: "Sync",
    end: at("23:57"),
    attendance: "accepted",
    refs: ["event:1"],
    project: "Meetings",
  };
  const on = { branch: "feat/pr-7-work" };
  const d = day(meeting, prompt("23:56", "a", on), github("pr", "23:58", 7));
  expect(blocks(d)).toEqual(["23:30-23:57 Sync", "23:57-00:00 Session a (PR #7)"]);
});

describe("reviewing is one piece of work", () => {
  it("across the day, with the conversation where you tried the pull request out", () => {
    const d = day(
      prompt("10:00", "a", { title: "Check PR 7" }),
      github("review", "12:00", 7),
      prompt("15:00", "a", { title: "Check PR 7" }),
    );
    expect(rows(d)).toEqual(["Code Review: Review Pull 7 (PR #7)"]);
    expect(d.blocks.map((b) => b.kind)).toEqual(["review", "review", "review"]);
  });

  it("with a conversation that linked it while you tried it out", () => {
    const tried = { title: "Check PR 7" };
    const d = day(prompt("10:00", "a", tried), link("10:01", "a", 7), github("review", "12:00", 7));
    expect(rows(d)).toEqual(["Code Review: Review Pull 7 (PR #7)"]);
  });

  it("with a thread whose subthread had its branch out", () => {
    const d = day(
      prompt("10:00", "a", { thread: "T" }),
      turn("10:01", "10:05", "b", { thread: "T", subthread: true, branch: "feat/pr-7-work" }),
      github("review", "12:00", 7),
    );
    expect(rows(d)).toEqual(["Code Review: Review Pull 7 (PR #7)"]);
  });

  it("but not a conversation that opened a pull request of its own", () => {
    const d = day(
      prompt("10:00", "a", { title: "Fix login" }),
      turn("10:01", "10:05", "a", { branch: "feat/pr-7-work", title: "Fix login" }),
      link("10:06", "a", 8),
      github("pr", "10:06", 8),
      github("review", "12:00", 7),
    );
    expect(rows(d)).toEqual([
      "Development: Fix login (PR #8)",
      "Code Review: Review Pull 7 (PR #7)",
    ]);
  });

  it("nor every conversation on the shared branch a release came from", () => {
    const d = day(prompt("10:00", "a"), github("review", "12:00", 7, { branch: "develop" }));
    expect(rows(d)).toEqual(["Development: Session a", "Code Review: Review Pull 7 (PR #7)"]);
  });

  it("nor one that only linked it, or those in another project", () => {
    const ops = { project: "Ops" };
    const d = day(
      prompt("10:00", "a"),
      link("10:01", "a", 7),
      prompt("11:00", "b", { title: "Check PR 7", ...ops }),
      prompt("11:10", "c", { title: "Ship PR 7", ...ops }),
      github("review", "12:00", 7),
    );
    expect(rows(d)).toEqual([
      "Development: Session a",
      "Development: Check PR 7",
      "Development: Ship PR 7",
      "Code Review: Review Pull 7 (PR #7)",
    ]);
  });

  it("nor one in another repo of the project, whose own #7 it is", () => {
    const both = fixtureConfig({
      projects: ["acme/api", "acme/cli", "me/api"].map((repo) => ({
        name: "Shop",
        match: { repo },
      })),
    });
    const cli = { repo: "acme/cli" };
    const pr = (hhmm: string, repo: string) =>
      github("review", hhmm, 7, { repo, title: `Pull ${repo}`, refs: [`pr:${repo}#7`] });
    const kinds = (...acts: Activity[]) => rows(buildDay(D, acts, both));
    expect(
      kinds(prompt("10:00", "a", { title: "Fix #7", ...cli }), pr("12:00", "acme/api")),
    ).toEqual(["Development: Fix #7", "Code Review: Review Pull acme/api (PR #7)"]);
    // Each goes with its own repo's, also from a fork of it.
    expect(
      kinds(
        prompt("09:00", "a", { title: "Check PR 7", ...cli }),
        prompt("10:00", "b", { title: "Check PR 7", repo: "me/API" }),
        pr("12:00", "acme/api"),
        pr("15:00", "acme/cli"),
      ),
    ).toEqual([
      "Code Review: Review Pull acme/cli (PR #7)",
      "Code Review: Review Pull acme/api (PR #7)",
    ]);
  });

  describe("when a title or repo says which pull request", () => {
    const shop = fixtureConfig({
      projects: ["acme/api", "other/api", "acme/cli"].map((repo) => ({
        name: "Shop",
        match: { repo },
      })),
    });
    const pr = (hhmm: string, repo: string) =>
      github("review", hhmm, 7, { repo, title: `Pull ${repo}`, refs: [`pr:${repo}#7`] });
    /** What a session in acme/api with this title counts as, with these reviewed later. */
    const first = (title: string, ...reviewed: string[]) => {
      const acts = [
        prompt("09:00", "a", { title }),
        ...reviewed.map((repo, i) => pr(`${12 + i * 2}:00`, repo)),
      ];
      return buildDay(D, acts, shop).blocks[0]?.summary;
    };

    it("its own repo's comes before a namesake's", () => {
      expect(first("Check PR 7", "other/api", "acme/api")).toBe("Review Pull acme/api (PR #7)");
      expect(first("Check PR 7", "acme/api", "other/api")).toBe("Review Pull acme/api (PR #7)");
    });

    it("a title naming a repo means that repo's", () => {
      const cli = "Review Pull acme/cli (PR #7)";
      for (const title of [
        "Try acme/cli#7",
        "Try cli#7",
        "Try https://github.com/acme/CLI/pull/7",
      ]) {
        expect([title, first(title, "acme/api")]).toEqual([title, title]);
        expect([title, first(title, "acme/api", "acme/cli")]).toEqual([title, cli]);
      }
      expect(first("Try other/api#7", "acme/api")).toBe("Try other/api#7");
      expect(first("Try acme/api#7", "acme/api")).toBe("Review Pull acme/api (PR #7)");
    });

    it("a branch of the same name in another repo isn't its branch, nor is having none", () => {
      const reviewed = (branch: string) => ({ ...pr("12:00", "acme/api"), branch });
      const kinds = (extra: Partial<Activity>, branch: string) =>
        buildDay(D, [prompt("09:00", "a", extra), reviewed(branch)], shop).blocks.map(
          (b) => b.kind,
        );
      const on = { branch: "fix/tests" };
      expect(kinds(on, "fix/tests")).toEqual(["review", "review"]);
      expect(kinds({ ...on, repo: "acme/cli" }, "fix/tests")).toEqual(["work", "review"]);
      expect(kinds({ branch: undefined }, "develop")).toEqual(["work", "review"]);
    });

    it("a build's number isn't one", () => {
      for (const title of ["Investigate CI build #7", "Why did run #7 fail", "Rerun job #7"])
        expect(first(title, "acme/api")).toBe(title);
    });
  });

  it("each pull request on its own", () => {
    const by = (n: number) => ({ refs: ["author:sam-example", `pr:acme/api#${n}`] });
    const d = day(github("review", "10:00", 7, by(7)), github("review_comment", "14:00", 8, by(8)));
    expect(rows(d)).toEqual([
      "Code Review: Review Pull 7 (PR #7)",
      "Code Review: Review Pull 8 (PR #8)",
    ]);
  });
});

describe("an issue you open joins", () => {
  const about = { refs: ["issue:acme/api#90"], branch: undefined, title: "Users log out" };
  const issue = github("issue", "10:12", 0, about);

  it("the conversation you last typed in", () => {
    const d = day(
      prompt("10:00", "a"),
      turn("10:01", "10:30", "a"), // still running when you moved on
      prompt("10:10", "b"),
      issue,
    );
    const having = d.blocks.filter((b) => b.evidence.some((e) => e.kind === "issue"));
    expect(having.map((b) => b.summary)).toEqual(["Session b"]);
  });

  it("nothing in another project, or that you'd left a while before", () => {
    const rowsWith = (a: Activity) => rows(day(a, issue));
    const own = "Development: Open issue Users log out (#90)";
    expect(rowsWith(prompt("10:05", "a", { repo: "acme/web" }))).toEqual([
      "Development: Session a",
      own,
    ]);
    expect(rowsWith(prompt("09:00", "a"))).toEqual(["Development: Session a", own]);
  });
});
