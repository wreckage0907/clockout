import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  type AgentSession,
  changedSince,
  contentText,
  jsonLines,
  parseTime,
  requireFolder,
  type SessionEvent,
  sentForYou,
  sessionActivities,
} from "../agent-session";
import { repoForDir } from "../git-remote";
import type { DateRange, Source } from "../types";
import { detectClaudeCode, projectsDir } from "./paths";

export interface ClaudeCodeConfig {
  type: "claude-code";
  projects_dir?: string | undefined;
  exclude?: string[] | undefined;
}

// Only the fields Clockout uses; everything else in a line is ignored.
const line = z.object({
  type: z.string(),
  timestamp: z.string().optional(),
  sessionId: z.string().optional(),
  cwd: z.string().optional(),
  gitBranch: z.string().optional(),
  isSidechain: z.boolean().optional(),
  isMeta: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  /** Who sent a user message: "human", or e.g. "task-notification", "peer", "coordinator". */
  origin: z.object({ kind: z.string().optional() }).optional(),
  /** "typed"/"keyboard" for you, "system" for one Claude Code sent itself. */
  promptSource: z.string().optional(),
  aiTitle: z.string().optional(),
  customTitle: z.string().optional(),
  prNumber: z.number().optional(),
  prRepository: z.string().optional(),
  message: z.object({ content: z.unknown() }).optional(),
});
type Line = z.infer<typeof line>;

export const claudeCode: Source<ClaudeCodeConfig> = {
  id: "claude-code",
  name: "Claude Code",
  detect: detectClaudeCode,
  async *collect(range, cfg, ctx) {
    const resolveRepo = ctx.resolveRepo ?? repoForDir;
    const skip = new Set(cfg.exclude ?? []);
    const dir = projectsDir(ctx, cfg.projects_dir);
    await requireFolder("Claude Code", dir);
    for await (const file of sessionFiles(dir, range, skip)) {
      const session = await readSession(file);
      yield* sessionActivities("claude-code", session, range, resolveRepo);
    }
  },
};

/** Session files that could contain events in `range` (modified on or after its start). */
async function* sessionFiles(
  dir: string,
  range: DateRange,
  skip: Set<string>,
): AsyncGenerator<string> {
  let projects: string[];
  try {
    projects = await readdir(dir);
  } catch {
    return;
  }
  for (const project of projects) {
    if (skip.has(project)) continue;
    let files: string[];
    try {
      files = await readdir(join(dir, project));
    } catch {
      continue;
    }
    for (const name of files) {
      if (!name.endsWith(".jsonl")) continue;
      const file = join(dir, project, name);
      if (await changedSince(file, range.from)) yield file;
    }
  }
}

export async function readSession(file: string): Promise<AgentSession> {
  const events: SessionEvent[] = [];
  const prs: NonNullable<AgentSession["prs"]> = [];
  let aiTitle: string | undefined;
  let customTitle: string | undefined;
  let sessionId = "";
  let skipped = 0;
  for await (const raw of jsonLines(file)) {
    const result = line.safeParse(raw);
    if (!result.success) {
      skipped++;
      continue;
    }
    const parsed: Line = result.data;
    sessionId ||= parsed.sessionId ?? "";
    if (parsed.type === "ai-title" && parsed.aiTitle) {
      aiTitle = parsed.aiTitle; // titles are refined during a session; the last one wins
      continue;
    }
    if (parsed.type === "custom-title") {
      customTitle = parsed.customTitle;
      continue;
    }
    if (parsed.isSidechain || parsed.isMeta || !parsed.timestamp) continue;
    const at = parseTime(parsed.timestamp);
    if (!at) {
      skipped++;
      continue;
    }
    if (parsed.type === "pr-link") {
      if (parsed.prRepository && parsed.prNumber)
        prs.push({ at, pr: `${parsed.prRepository}#${parsed.prNumber}` });
      continue;
    }
    const kind = eventKind(parsed);
    if (kind) events.push({ at, kind, cwd: parsed.cwd, branch: parsed.gitBranch });
  }
  // A name you gave it (/rename), or the app running Claude Code did, over Claude Code's own.
  return { sessionId, title: customTitle || aiTitle, events, prs, skipped };
}

function eventKind(l: Line): SessionEvent["kind"] | null {
  if (l.type === "assistant") return "agent";
  // A compaction summary is logged as a message in the middle of a turn.
  if (l.type !== "user" || l.isCompactSummary || !isHumanPrompt(l.message?.content)) return null;
  return fromYou(l) ? "prompt" : "sent";
}

/**
 * A message you sent, not one Claude Code or the app running it wrote in your place: a background
 * task finishing, a message from another session. The log says so for what you type in the
 * terminal; when it doesn't say, the words do.
 */
function fromYou(l: Line): boolean {
  if (l.promptSource === "system") return false;
  if (l.origin?.kind) return l.origin.kind === "human";
  return !sentForYou(contentText(l.message?.content));
}

/** A typed prompt, as opposed to a tool result or local command output that Claude Code logs as `user`. */
export function isHumanPrompt(content: unknown): boolean {
  if (typeof content === "string") return !content.startsWith("<local-command-");
  if (!Array.isArray(content)) return false;
  return content.some(
    (part) =>
      typeof part === "object" && part !== null && (part as { type?: unknown }).type === "text",
  );
}
