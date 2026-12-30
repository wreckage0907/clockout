import { z } from "zod";
import type { DescriptionStyle } from "../config/schema";
import { hasSecret, redactSecrets } from "../core/secrets";
import { prNumber, workBranch } from "../core/summarize";
import { cleanText } from "../core/text";
import { rowKey } from "../core/timesheet";
import type { Block, Day } from "../core/types";
import type { LlmBackend } from "./types";

const FORMAT: Record<DescriptionStyle["format"], string> = {
  imperative: 'start with an imperative verb ("Fix", "Add", "Review", "Investigate")',
  past: 'start with a past-tense verb ("Fixed", "Added", "Reviewed", "Investigated")',
  continuous: 'start with an -ing verb ("Fixing", "Adding", "Reviewing", "Investigating")',
};
const LENGTH: Record<DescriptionStyle["length"], { rule: string; max: number }> = {
  short: { rule: "3 to 8 words", max: 120 },
  medium: { rule: "one sentence of 8 to 15 words", max: 200 },
  long: { rule: "one or two sentences, up to 30 words in all", max: 400 },
};
const DEFAULT_STYLE: DescriptionStyle = { format: "imperative", length: "short" };

/** What they asked Clockout to remember, as prompt lines; nothing when there's nothing to say. */
export function remembered(memories: readonly string[] | undefined): string {
  const said = (memories ?? []).map((m) => `- ${m}`).join("\n");
  return said
    ? `\nThings they asked you to remember, followed unless they break the rules above:\n${said}`
    : "";
}

/** The instructions for a style: the fixed rules, then the person's own words and examples. */
function systemFor(style: DescriptionStyle, memories: readonly string[] = []): string {
  const own = [
    style.instructions
      ? `\nTheir own prompt for how descriptions should read, followed unless it breaks the rules above:\n${style.instructions}`
      : "",
    style.examples?.length
      ? `\nDescriptions they wrote before. Match their style, not their content:\n${style.examples.map((e) => `- ${e}`).join("\n")}`
      : "",
    remembered(memories),
  ].join("");
  return `You write timesheet descriptions. For each piece of work in a day you get the evidence: coding-session titles, pull requests, branches, reviewed PRs, issues opened or commented on.
Write one description per id:
- ${LENGTH[style.length].rule}; ${FORMAT[style.format]}.
- Keep PR numbers as "(PR #n)" when a PR was opened or reviewed.
- Say what was worked on, never where: no branch names, no "on the develop branch". A branch's name is only a hint at what the work was.
- Only use facts in the evidence. No guesses, no caveats, no mention of what you can't see.
- Each id is a different piece of work and its own timesheet entry: no two get the same description.
- Plain text, no quotes, no trailing period.${own}`;
}

function outputFor(style: DescriptionStyle) {
  const max = LENGTH[style.length].max;
  return z.object({
    summaries: z.array(z.object({ id: z.string(), summary: z.string().min(1).max(max) })),
  });
}

/**
 * Evidence that identifies a block's content, and the style when it isn't the default; equal
 * signatures can reuse a cached summary, so changing the style writes them again.
 */
export function blockSignature(
  b: Block,
  style: DescriptionStyle = DEFAULT_STYLE,
  memories: readonly string[] = [],
): string {
  const evidence = evidenceOf(b);
  const custom =
    style.format !== DEFAULT_STYLE.format ||
    style.length !== DEFAULT_STYLE.length ||
    !!style.instructions ||
    !!style.examples?.length ||
    memories.length > 0;
  return JSON.stringify(
    custom ? { evidence, style, ...(memories.length ? { memories } : {}) } : evidence,
  );
}

function evidenceOf(b: Block) {
  const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];
  const discussed = uniq(
    b.evidence
      .filter((a) => a.kind === "issue" || a.kind === "comment")
      .map((a) => `${a.kind === "issue" ? "opened" : "commented on"} ${a.title ?? ""}`.trim()),
  );
  return {
    kind: b.kind,
    project: b.project,
    sessions: uniq(b.evidence.filter((a) => a.kind === "prompt").map((a) => a.title)),
    openedPrs: uniq(
      b.evidence
        .filter((a) => a.kind === "pr")
        .map((a) => `#${prNumber(a)} ${a.title ?? ""}`.trim()),
    ),
    reviewedPrs: uniq(
      b.evidence
        .filter((a) => a.kind === "review" || a.kind === "review_comment")
        .map((a) => `#${prNumber(a)} ${a.title ?? ""}`.trim()),
    ),
    branches: uniq(b.evidence.map((a) => workBranch(a.branch))),
    // Only when there are some, so blocks without them keep their cached summaries.
    ...(discussed.length ? { discussed } : {}),
  };
}

/** Whether the evidence names the work at all; without that an AI could only pad out the project's name. */
function saysWhat(b: Block): boolean {
  const { kind: _, project: __, ...named } = evidenceOf(b);
  return Object.values(named).some((names) => names.length > 0);
}

/**
 * Better one-line summaries for work and review blocks, reusing `cache` (signature → summary).
 * Meetings keep their calendar titles. Returns the summaries for this day, by block id.
 */
export async function summarizeDay(
  day: Day,
  backend: LlmBackend,
  cache: Record<string, string>,
  style: DescriptionStyle = DEFAULT_STYLE,
  memories: readonly string[] = [],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  // The blocks of one piece of work are one question, about all their evidence, so they stay one
  // row however the AI words it. So are two pieces of work whose evidence reads the same.
  const works = new Map<string, Block[]>();
  for (const b of day.blocks) {
    const work = b.work ?? rowKey(b);
    if (b.kind !== "meeting") works.set(work, [...(works.get(work) ?? []), b]);
  }
  const asked = new Map<string, { b: Block; blocks: Block[] }>();
  for (const blocks of works.values()) {
    const b = { ...(blocks[0] as Block), evidence: blocks.flatMap((x) => x.evidence) };
    if (!saysWhat(b)) continue;
    const signature = blockSignature(b, style, memories);
    const hit = cache[signature];
    const same = asked.get(signature);
    if (hit) for (const x of blocks) result.set(x.id, hit);
    else if (same) same.blocks.push(...blocks);
    else asked.set(signature, { b, blocks });
  }
  if (asked.size === 0) return result;

  // A session title can hold a pasted key: it isn't sent.
  const prompt = redactSecrets(
    JSON.stringify(
      [...asked.values()].map(({ b }) => ({ id: b.id, ...evidenceOf(b) })),
      null,
      2,
    ),
  );
  const { summaries } = await backend.complete({
    system: systemFor(style, memories),
    prompt,
    schema: outputFor(style),
  });
  const wanted = new Map([...asked].map(([signature, a]) => [a.b.id, { signature, ...a }]));
  for (const { id, summary } of summaries) {
    const work = wanted.get(id);
    if (!work) continue;
    const clean = cleanText(summary).replace(/\.$/, "");
    // Never onto the timesheet: the title it came from stays instead.
    if (!clean || hasSecret(clean)) continue;
    for (const b of work.blocks) result.set(b.id, clean);
    cache[work.signature] = clean;
  }
  return result;
}
