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
    '[T3 Code: the agent in T3 thread "a1" on linked environment "e1" sent this message, not the user.]',
    "[T3 Code: this message came through T3 Code's tools, not from the user typing in this chat.]",
    '[T3 Code: scheduled task "s1" sent this prompt, not the user typing in this chat.]',
    'Delegated task "Review" [completed] in child thread b2 (…b2):',
    "Delegated task [failed] (…b2):",
    "Delegated task b2 is blocked on a question. Use t3_pending_request with {}",
    "Delegated task b2 reached a terminal state. Use task_status with taskId b2",
    'Delegated task finished. Read the result with task_status {"taskId":"b2"}',
    'Delegated tasks finished. Call task_status once per taskId in ["b2","b3"]',
    "Update on pull request #42 (acme/api#42), which T3 Code is watching for you:",
    "The thread you launched, [Fix login](t3-thread://v2/x/y), ended: completed.",
    "The thread you launched, thread:b2, ended: failed.",
    "Continue where you left off. Your last turn was cut short, so check first.",
  ]) {
    expect([sent, sentForYou(sent)]).toEqual([sent, true]);
    expect(sentForYou(`Why does it say: ${sent}`)).toBe(false);
  }
});

it("sentForYou leaves your own words about those things alone", () => {
  for (const typed of [
    'Background command "pnpm test" failed again. Can you debug it?',
    "Delegated task handling is broken, fix it",
    "Delegated tasks finished, now merge",
    "[T3 Code: the threads view] looks wrong",
    "The thread you launched, is it done?",
    "Continue where you left off",
  ])
    expect([typed, sentForYou(typed)]).toEqual([typed, false]);
});

it("a message sent in your place starts a turn of its own, and isn't a prompt", async () => {
  const at = (hhmm: string) => new Date(`2026-10-20T${hhmm}:00Z`);
  const session: AgentSession = {
    sessionId: "s",
    skipped: 0,
    events: [
      { at: at("10:00"), kind: "prompt" },
      { at: at("10:01"), kind: "agent" },
      { at: at("10:02"), kind: "agent" },
      { at: at("11:00"), kind: "sent" },
      { at: at("11:01"), kind: "agent" },
      { at: at("11:05"), kind: "agent" },
      { at: at("12:00"), kind: "prompt" },
      { at: at("12:01"), kind: "agent" },
    ],
  };
  const range = { from: at("00:00"), to: at("23:59") };
  const found: string[] = [];
  const time = (d?: Date) => d?.toISOString().slice(11, 16) ?? "";
  for await (const a of sessionActivities("test", session, range, async () => undefined))
    found.push(`${a.kind} ${time(a.start)}-${time(a.end)}${a.unprompted ? " unprompted" : ""}`);
  expect(found).toEqual([
    "prompt 10:00-",
    "agent_turn 10:01-10:02",
    "agent_turn 11:01-11:05 unprompted",
    "prompt 12:00-",
    "agent_turn 12:01-12:01",
  ]);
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
