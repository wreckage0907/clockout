import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildDb } from "./sqlite-fixture";

// Writes the agents' own log files, in the layout each one uses, from a short script of what
// happened: planted days read like the real thing without copying anyone's.

const DATE = "2026-10-16";
/** "HH:MM" in Asia/Kolkata on the planted day. */
export const at = (hhmm: string) => new Date(`${DATE}T${hhmm}:00+05:30`);

/** What T3 Code puts before a message one thread's agent sends another. */
export const fromAgent = (thread: string, text: string) =>
  `[T3 Code: the agent in T3 thread "${thread}" sent this message, not the user.]\n\n${text}`;

/** One step: a message (yours, or any text T3 Code sent as you), the agent's reply, a PR link. */
export type Step = [time: string, what: { says: string } | { until: string } | { pr: number }];

export interface Session {
  id: string;
  cwd: string;
  branch?: string;
  title?: string;
  steps: Step[];
}

const REPO = "acme/api";

export async function claudeSession(home: string, s: Session): Promise<void> {
  const common = { sessionId: s.id, cwd: s.cwd, gitBranch: s.branch, isSidechain: false };
  const lines: object[] = s.title ? [{ type: "custom-title", customTitle: s.title }] : [];
  for (const [time, what] of s.steps) {
    const timestamp = at(time).toISOString();
    if ("says" in what) {
      const message = { role: "user", content: [{ type: "text", text: what.says }] };
      lines.push({ type: "user", ...common, timestamp, promptSource: "sdk", message });
    } else if ("pr" in what) {
      // Claude Code repeats the link on later turns too.
      const link = { type: "pr-link", sessionId: s.id, prNumber: what.pr, prRepository: REPO };
      lines.push({ ...link, timestamp }, { ...link, timestamp });
    } else {
      const message = { role: "assistant", content: [{ type: "text", text: "ok" }] };
      for (const t of [timestamp, at(what.until).toISOString()])
        lines.push({ type: "assistant", ...common, timestamp: t, message });
    }
  }
  const file = join(home, ".claude", "projects", s.cwd.replace(/\W/g, "-"), `${s.id}.jsonl`);
  await writeLines(file, lines);
}

export async function codexSession(home: string, s: Session): Promise<void> {
  const git = { branch: s.branch, repository_url: `https://github.com/${REPO}.git` };
  const first = at(s.steps[0]?.[0] ?? "00:00").toISOString();
  const lines: object[] = [
    { timestamp: first, type: "session_meta", payload: { id: s.id, cwd: s.cwd, git } },
  ];
  for (const [time, what] of s.steps) {
    const timestamp = at(time).toISOString();
    if ("says" in what) {
      const item = { type: "UserMessage", content: [{ type: "text", text: what.says }] };
      lines.push({ timestamp, type: "event_msg", payload: { type: "item_completed", item } });
    } else if ("until" in what) {
      const payload = { type: "message", role: "assistant" };
      for (const t of [timestamp, at(what.until).toISOString()])
        lines.push({ timestamp: t, type: "response_item", payload });
    }
  }
  const dir = join(home, ".codex", "sessions", ...DATE.split("-"));
  await writeLines(join(dir, `rollout-${DATE}-${s.id}.jsonl`), lines);
}

/** An opencode database with the fixture's tables and none of its sessions. */
export async function emptyOpencodeDb(file: string): Promise<void> {
  await buildDb(new URL("../fixtures/opencode/opencode.sql", import.meta.url).pathname, file);
  const db = new DatabaseSync(file);
  db.exec("DELETE FROM session_message; DELETE FROM session_v2;");
  db.close();
}

/** Adds a session to a database made with `emptyOpencodeDb`. */
export function opencodeSession(file: string, s: Session): void {
  const db = new DatabaseSync(file);
  const times = s.steps.map(([t]) => at(t).getTime());
  db.prepare("INSERT INTO session_v2 VALUES (?, 'p', NULL, ?, ?, ?, '2.0.32', ?, ?)").run(
    s.id,
    s.id,
    s.cwd,
    s.title ?? null,
    Math.min(...times),
    Math.max(...times),
  );
  const add = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)");
  s.steps.forEach(([time, what], i) => {
    const t = at(time).getTime();
    const [type, data] =
      "says" in what
        ? ["user", { time: { created: t }, text: what.says }]
        : [
            "assistant",
            { time: { created: t, completed: "until" in what ? at(what.until).getTime() : t } },
          ];
    add.run(`${s.id}-${i}`, s.id, type, i, t, t, JSON.stringify(data));
  });
  db.close();
}

async function writeLines(file: string, lines: object[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
}
