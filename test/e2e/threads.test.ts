import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claudeSession,
  codexSession,
  emptyOpencodeDb,
  fromAgent,
  opencodeSession,
} from "../helpers/agent-logs";
import { plantT3, type T3Thread } from "../helpers/t3-db";
import { DATE, fakeServer, type Sandbox, sandbox } from "./helpers";

// ADR 0014 from the outside: a planted home where one task ran as a thread with subthreads in
// three other agents, beside other threads in the same checkout on the same branch.

const checkout = "/Users/dev/code/acme-api";
const worktree = "/Users/dev/.t3/worktrees/acme-api/w1";
const branch = "fix/session-timeout"; // what the shared checkout happens to be on, all day

const threads: T3Thread[] = [
  { id: "T-login", title: "Rate limit the login form", sessions: ["c-login"] },
  { id: "T-review", title: "Review PR #301", sessions: ["ses_review"], parent: "T-login" },
  { id: "T-load", title: "Load test the limiter", sessions: ["x-load"], parent: "T-login" },
  { id: "T-deep", title: "Check the Redis key", sessions: ["c-deep"], parent: "T-review" },
  { id: "T-notes", title: "Release notes for 2.4", sessions: ["c-notes"] },
  { id: "T-round", title: "Fix invoice rounding", sessions: ["ses_round"] },
  { id: "T-sdk", title: "Upgrade the SDK", sessions: ["c-sdk", "x-sdk"] },
  { id: "T-audit", title: "Nightly audit", sessions: ["c-audit"] },
];

/** Every agent's logs for the day, in `home`. */
async function plantLogs(home: string): Promise<void> {
  const inCheckout = { cwd: checkout, branch };
  await claudeSession(home, {
    ...inCheckout,
    id: "c-login",
    title: "Rate limit the login form",
    steps: [
      ["10:00", { says: "limit login attempts per IP" }],
      ["10:01", { until: "10:08" }],
      ["10:12", { says: "use redis for the counter" }],
      ["10:13", { until: "10:20" }],
      ["10:24", { says: "open a pr and get it reviewed" }],
      ["10:25", { until: "10:28" }],
      ["10:28", { pr: 301 }],
      // The subthreads reporting back: nobody typed these.
      ["10:55", { says: 'Delegated task "Review PR #301" [completed] (…1a):\nNo findings.' }],
      ["10:56", { until: "10:58" }],
      ["13:00", { says: "merge it" }], // back to it after two other tasks
      ["13:01", { until: "13:04" }],
    ],
  });
  await claudeSession(home, {
    id: "c-deep",
    cwd: worktree,
    title: "Check the Redis key",
    branch: "feat/login-limit",
    steps: [
      ["10:46", { says: fromAgent("T-review", "Is the key per IP?") }],
      ["10:47", { until: "10:49" }],
      ["10:50", { says: "also check ipv6" }],
    ],
  });
  await codexSession(home, {
    id: "x-load",
    cwd: worktree,
    branch: "feat/login-limit",
    steps: [
      ["10:38", { says: fromAgent("T-login", "Load test it") }],
      ["10:39", { until: "10:43" }],
      ["10:44", { says: "try 500 rps" }],
    ],
  });
  const inOpencode = join(home, "opencode.db");
  opencodeSession(inOpencode, {
    id: "ses_review",
    cwd: worktree,
    title: "Review PR #301",
    steps: [
      ["10:30", { says: fromAgent("T-login", "Review PR #301") }],
      ["10:31", { until: "10:35" }],
      ["10:36", { says: "look at the ttl too" }],
    ],
  });
  // A second thread in the same checkout, on the same branch, that also touched the PR.
  await claudeSession(home, {
    ...inCheckout,
    id: "c-notes",
    title: "Release notes for 2.4",
    steps: [
      ["11:30", { says: "write the release notes" }],
      ["11:31", { until: "11:40" }],
      ["11:45", { says: "mention the login limit" }],
      ["11:46", { pr: 301 }],
      ["11:47", { until: "11:55" }],
    ],
  });
  opencodeSession(inOpencode, {
    id: "ses_round",
    cwd: checkout,
    title: "Fix invoice rounding",
    steps: [
      ["12:20", { says: "totals are a cent off" }],
      ["12:21", { until: "12:30" }],
      ["12:35", { says: "add a test" }],
      ["12:36", { until: "12:45" }],
    ],
  });
  // One thread that changed agents halfway.
  await claudeSession(home, {
    ...inCheckout,
    id: "c-sdk",
    title: "Upgrade the SDK",
    steps: [
      ["14:00", { says: "bump the sdk" }],
      ["14:01", { until: "14:10" }],
    ],
  });
  await codexSession(home, {
    ...inCheckout,
    id: "x-sdk",
    steps: [
      ["14:15", { says: "fix the type errors" }],
      ["14:16", { until: "14:25" }],
    ],
  });
  // An agent working for hours for another agent, with nothing from you.
  await claudeSession(home, {
    ...inCheckout,
    id: "c-audit",
    title: "Nightly audit",
    steps: [
      ["15:00", { says: fromAgent("T-elsewhere", "Audit every endpoint") }],
      ["15:01", { until: "17:30" }],
    ],
  });
}

const toml = (home: string) => `[me]
name = "Dev"
emails = ["dev@example.com"]
timezone = "Asia/Kolkata"

[day]
working_hours = "10:00-18:00"

[ai]
backend = "none"

[[sources]]
type = "claude-code"

[[sources]]
type = "codex"

[[sources]]
type = "opencode"
db = "${join(home, "opencode.db")}"

[[sources]]
type = "github"
`;

const repository = { nameWithOwner: "acme/api" };
/** GitHub knows one pull request, opened at 10:28 from the subthreads' branch. */
const contributions = {
  data: {
    viewer: {
      login: "dev-example",
      contributionsCollection: {
        pullRequestContributions: {
          nodes: [
            {
              pullRequest: {
                number: 301,
                title: "feat: limit login attempts",
                createdAt: `${DATE}T04:58:00Z`,
                headRefName: "feat/login-limit",
                repository,
              },
            },
          ],
        },
        pullRequestReviewContributions: { nodes: [] },
        issueContributions: { nodes: [] },
      },
      issueComments: { nodes: [] },
    },
  },
};

let github: Awaited<ReturnType<typeof fakeServer>>;
beforeAll(async () => {
  github = await fakeServer(() => ({ json: contributions }));
});
afterAll(() => github.close());

async function planted(t3: T3Thread[] | "damaged" | null): Promise<Sandbox> {
  const sb = await sandbox();
  await emptyOpencodeDb(join(sb.home, "opencode.db"));
  await plantLogs(sb.home);
  if (t3 === "damaged") {
    await mkdir(join(sb.home, ".t3", "userdata"), { recursive: true });
    await writeFile(
      join(sb.home, ".t3", "userdata", "statev2.sqlite"),
      "not a database ".repeat(99),
    );
  } else if (t3) await plantT3(join(sb.home, ".t3"), t3);
  await sb.writeConfig(toml(sb.home));
  return sb;
}

interface Row {
  project: string;
  task: string;
  hours: number;
  description: string;
}

/** The day's whole timesheet as exported, and what the day command printed. */
async function sheet(
  sb: Sandbox,
): Promise<{ rows: string[]; hours: number; plain: string; stderr: string }> {
  const env = { GITHUB_TOKEN: "test-token", GITHUB_GRAPHQL_URL: `${github.origin}/graphql` };
  const day = await sb.run(["day", DATE, "--no-ai", "--plain"], { env });
  expect(day.code, day.stderr).toBe(0);
  const out = await sb.run(["export", DATE, "--no-ai", "-f", "json"], { env });
  expect(out.code, out.stderr).toBe(0);
  const rows = JSON.parse(out.stdout) as Row[];
  expect(new Set(rows.map((r) => `${r.project} ${r.task}`))).toEqual(
    new Set(["acme/api Development"]),
  );
  return {
    rows: rows.map((r) => `${r.hours}h ${r.description}`),
    hours: rows.reduce((sum, r) => sum + r.hours, 0),
    plain: day.stdout,
    stderr: day.stderr,
  };
}

describe("a day of threads and subthreads", () => {
  it("is one row per thread, with its subthreads and pull request in it", async () => {
    const { rows, plain, stderr } = await sheet(await planted(threads));
    expect(stderr).toBe("");
    expect(rows).toEqual([
      "1h Rate limit the login form (PR #301)",
      "0.5h Release notes for 2.4",
      "0.5h Fix invoice rounding",
      "0.5h Upgrade the SDK",
    ]);
    // The task's time runs through its subthreads, stops at the last thing you typed (not at
    // the result an agent sent back at 10:55), and picks up again when you came back to it.
    expect(plain).toMatch(/10:00–10:55 .*Rate limit the login form/);
    expect(plain).toMatch(/13:00–13:09 .*Rate limit the login form/);
    // Hours of an agent working for another agent are a question, never time.
    expect(plain).toContain("Nothing from you 14:30–18:00, but an agent was working in acme/api");
    expect(plain).not.toContain("Nightly audit");
  });

  it("keeps threads apart that no agent started, however alike their work", async () => {
    const apart = threads.map(({ parent: _, ...t }) => t);
    const { rows } = await sheet(await planted(apart));
    expect(rows).toEqual([
      "0.75h Rate limit the login form (PR #301)",
      "0.25h Review PR #301",
      "0.25h Load test the limiter",
      "0.25h Check the Redis key",
      "0.5h Release notes for 2.4",
      "0.5h Fix invoice rounding",
      "0.5h Upgrade the SDK",
    ]);
  });

  it("without T3 Code, has a row per session and nothing to complain about", async () => {
    const { rows, stderr } = await sheet(await planted(null));
    expect(stderr).toBe("");
    expect(rows).toHaveLength(8); // the thread that changed agents is two sessions
    expect(rows[0]).toBe("0.75h Rate limit the login form (PR #301)");
  });

  it("says so when T3 Code's database can't be read, and still has the whole day", async () => {
    const { rows, stderr } = await sheet(await planted("damaged"));
    expect(stderr).toMatch(/^warning: T3 Code: couldn't read which threads belong together/);
    expect(rows).toHaveLength(8);
  });
});
