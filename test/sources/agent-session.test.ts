import { describe, expect, it } from "vitest";
import type { Activity } from "../../src/core/types";
import {
  type AgentSession,
  contentText,
  sentForYou,
  sessionActivities,
} from "../../src/sources/agent-session";

describe("contentText", () => {
  it("joins the text parts and skips everything else", () => {
    expect(contentText("Fix it")).toBe("Fix it");
    const parts = [{ type: "text", text: "Fix " }, { type: "image" }, { text: 7 }, null, "x"];
    expect(contentText([...parts, { type: "text", text: "it" }])).toBe("Fix it");
    expect(contentText(undefined)).toBe("");
    expect(contentText({ text: "not a list" })).toBe("");
  });
});

it("sentForYou leaves a message of yours that quotes one alone", () => {
  for (const sent of [
    '[T3 Code: the agent in T3 thread "a1" sent this message, not the user.]',
    'Delegated task "Review" [completed] in child thread',
    "Update on pull request #42 (acme/api#42), which T3 Code is watching for you:",
    'Background command "pnpm test" was stopped',
    "The thread you launched, [Fix login](t3-thread://v2/x/y), ended.",
    "Continue where you left off. Your last turn was cut short, so check first.",
  ]) {
    expect(sentForYou(sent)).toBe(true);
    expect(sentForYou(`Why does it say: ${sent}`)).toBe(false);
  }
});

it("a day has what happened from its first moment up to the next day's", async () => {
  const at = (iso: string) => new Date(`2026-10-${iso}Z`);
  const session: AgentSession = {
    sessionId: "s",
    skipped: 0,
    events: ["19T23:59:59", "20T00:00:00", "20T23:59:59", "21T00:00:00"].map((t) => ({
      at: at(t),
      kind: "prompt",
    })),
    prs: [
      { at: at("20T00:00:00"), pr: "acme/api#7" },
      { at: at("21T00:00:00"), pr: "acme/api#8" },
    ],
  };
  const range = { from: at("20T00:00:00"), to: at("21T00:00:00") };
  const found: Activity[] = [];
  for await (const a of sessionActivities("test", session, range, async () => undefined))
    found.push(a);
  expect(found.map((a) => `${a.kind} ${a.start.toISOString().slice(8, 19)}`)).toEqual([
    "prompt 20T00:00:00",
    "prompt 20T23:59:59",
    "pr_link 20T00:00:00",
  ]);
});
