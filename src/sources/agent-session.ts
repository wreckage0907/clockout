import { createReadStream } from "node:fs";
import { access, constants, stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { tildify } from "../config/paths";
import type { Activity } from "../core/types";
import type { DateRange } from "./types";

// What coding-agent sources share: a session is a list of timed events, the user typing, a message
// sent in their place or the agent working, and becomes prompt and agent-turn activities the same way for every agent.

export interface SessionEvent {
  at: Date;
  /** "sent": a message an app or another agent wrote in your place. Not your time. */
  kind: "prompt" | "sent" | "agent";
  cwd?: string | undefined;
  branch?: string | undefined;
}

export interface AgentSession {
  sessionId: string;
  title?: string | undefined;
  /** "owner/name" when the log names it; otherwise resolved from each event's `cwd`. */
  repo?: string | undefined;
  events: SessionEvent[];
  /** Pull requests the session opened or worked on ("owner/name#42"), as the log links them. */
  prs?: { at: Date; pr: string }[];
  /** Lines that weren't valid JSON or didn't match the expected shape. */
  skipped: number;
}

/**
 * How messages start that T3 Code, an app that runs these agents, sends in your place: from an
 * agent in another thread or a scheduled task, work it handed out coming back, news of a pull
 * request, a turn picked up after a restart. The agents' logs can show them as typed by you.
 */
const SENT_FOR_YOU = [
  /^\[T3 Code: .*, not (?:from )?the user\b/,
  /^Delegated task (?:".*" )?\[\w+\] /,
  /^Delegated task \S+ (?:is blocked on a question\. Use t3_|reached a terminal state)/,
  /^Delegated tasks? finished\. (?:Read the result with|Call) task_status /,
  /^Update on pull request #\d+ \(\S+\), which T3 Code is watching for you:/,
  /^The thread you launched, .+, ended: /,
  /^Continue where you left off\. Your last turn was cut short,/,
];

/** A prompt an app or another agent wrote, so not time you spent. */
export function sentForYou(text: string): boolean {
  return SENT_FOR_YOU.some((start) => start.test(text));
}

/** The text of a message's content: a string, or a list of parts. */
export function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) =>
      typeof part === "object" && part !== null && "text" in part && typeof part.text === "string"
        ? part.text
        : "",
    )
    .join("");
}

/** Prompts become human activity; each run of agent events after a message becomes one agent turn. */
export async function* sessionActivities(
  source: string,
  session: AgentSession,
  range: DateRange,
  resolveRepo: (cwd: string) => Promise<string | undefined>,
): AsyncGenerator<Activity> {
  const inRange = (d: Date) => d >= range.from && d < range.to;
  const base = (e: SessionEvent) => ({
    source,
    title: session.title,
    cwd: e.cwd,
    branch: e.branch,
    sessionId: session.sessionId,
    refs: [`session:${session.sessionId}`],
  });
  const withRepo = async (a: Activity): Promise<Activity> => {
    const repo = session.repo ?? (a.cwd ? await resolveRepo(a.cwd) : undefined);
    return stripUndefined(repo ? { ...a, repo } : a);
  };

  let turn: { first: SessionEvent; last: SessionEvent } | null = null;
  let unprompted: true | undefined;
  const flush = async (): Promise<Activity | null> => {
    if (!turn || !inRange(turn.first.at)) return null;
    return withRepo({
      ...base(turn.first),
      kind: "agent_turn",
      actor: "agent",
      start: turn.first.at,
      end: turn.last.at,
      unprompted,
    });
  };

  for (const e of session.events) {
    if (e.kind === "agent") {
      turn = turn ? { first: turn.first, last: e } : { first: e, last: e };
      continue;
    }
    const done = await flush();
    if (done) yield done;
    turn = null;
    unprompted = e.kind === "sent" || undefined;
    if (e.kind === "prompt" && inRange(e.at))
      yield await withRepo({ ...base(e), kind: "prompt", actor: "human", start: e.at });
  }
  const done = await flush();
  if (done) yield done;

  const linked = new Set<string>();
  for (const { at, pr } of session.prs ?? []) {
    if (!inRange(at) || linked.has(pr)) continue;
    linked.add(pr); // logs repeat a link on every turn; the first says when it came up
    yield {
      source,
      kind: "pr_link",
      actor: "agent",
      start: at,
      sessionId: session.sessionId,
      refs: [`pr:${pr}`],
    };
  }
}

/**
 * Non-empty lines of a JSONL file, each parsed as JSON (`undefined` for a line that isn't). A file
 * that can't be read (permissions, deleted meanwhile) ends early rather than failing the source,
 * so one bad session doesn't hide all the others.
 */
export async function* jsonLines(file: string): AsyncGenerator<unknown> {
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  try {
    for await (const raw of lines) {
      if (!raw.trim()) continue;
      try {
        yield JSON.parse(raw) as unknown;
      } catch {
        yield undefined;
      }
    }
  } catch {
    // Unreadable: what was read so far stands.
  }
}

/**
 * Throws when a tool's folder is missing or unreadable, so the day says so (and keeps what was
 * saved from it) instead of quietly showing nothing from that tool.
 */
export async function requireFolder(name: string, dir: string): Promise<void> {
  const info = await stat(dir).catch(() => null);
  if (!info?.isDirectory())
    throw new Error(
      `${name}: no folder at ${tildify(dir)}. Check the folder in config.toml, or turn ${name} off in Setup (ctrl+p).`,
    );
  await access(dir, constants.R_OK | constants.X_OK).catch((err: unknown) => {
    throw new Error(`${name}: can't read ${tildify(dir)} (permission denied).`, { cause: err });
  });
}

/** A real file changed on or after `since`; older files can't hold events in a later range. */
export async function changedSince(file: string, since: Date): Promise<boolean> {
  const info = await stat(file).catch(() => null);
  return Boolean(info?.isFile() && info.mtime >= since);
}

/** An ISO timestamp as a Date, or null when it doesn't parse. */
export function parseTime(s: string | undefined): Date | null {
  if (!s) return null;
  const at = new Date(s);
  return Number.isNaN(at.getTime()) ? null : at;
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
