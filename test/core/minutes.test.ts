import { describe, expect, it } from "vitest";
import { applyEdits, describeEdits, placeTimeOps } from "../../src/core/edits";
import { blockHours, rowKey, setRowMinutesOps, timesheetRows } from "../../src/core/timesheet";
import type { Block, Day } from "../../src/core/types";
import { config, fixtureDay as day } from "../helpers/fake-app";

const apply = (ops: Parameters<typeof applyEdits>[1], on = day) => {
  const r = applyEdits(on, ops, config);
  expect(r.errors).toEqual([]);
  return r.day;
};
const hours = (d: typeof day, description: string) =>
  timesheetRows(d, config).find((r) => r.description === description)?.hours;

describe("lengths you set", () => {
  it("replace a block's times on the timesheet, exactly, without moving its times", () => {
    const b1 = day.blocks.find((b) => b.id === "b1");
    const after = apply([{ op: "update", id: "b1", minutes: 50 }]);
    const set = after.blocks.find((b) => b.id === "b1");
    expect(set?.minutes).toBe(50);
    expect([set?.start, set?.end]).toEqual([b1?.start, b1?.end]);
    expect(hours(after, "Daily standup")).toBeCloseTo(50 / 60); // not rounded to 0.75
    if (set) expect(blockHours(set, config)).toBeCloseTo(50 / 60);
  });

  it("are described in the proposed change", () => {
    expect(describeEdits(day, [{ op: "update", id: "b1", minutes: 45 }])).toEqual([
      "b1 Daily standup: length → 0h45",
    ]);
  });

  it("set a whole row: the first block carries it, the rest count zero", () => {
    const b2 = day.blocks.find((b) => b.id === "b2");
    if (!b2) throw new Error("fixture day changed");
    const ops = setRowMinutesOps(day, rowKey(b2), 90);
    expect(ops).toEqual([{ op: "update", id: "b2", minutes: 90 }]);
    expect(hours(apply(ops), "Fix auth token refresh (PR #87)")).toBe(1.5);
  });

  it("carry over a merge as the sum of what each part counted", () => {
    const set = apply([{ op: "update", id: "b2", minutes: 60 }]);
    const merged = apply([{ op: "merge", ids: ["b2", "b5"] }], set);
    const b5 = day.blocks.find((b) => b.id === "b5");
    const b5Minutes = b5 ? (b5.end.getTime() - b5.start.getTime()) / 60_000 : 0;
    expect(merged.blocks.find((b) => b.id === "b2")?.minutes).toBe(60 + b5Minutes);
  });

  it("are dropped by a split, which goes back to each half's times", () => {
    const set = apply([{ op: "update", id: "b2", minutes: 60 }]);
    const split = apply([{ op: "split", id: "b2", at: "11:00" }], set);
    expect(split.blocks.filter((b) => b.minutes !== undefined)).toEqual([]);
  });

  const EXPORT = "Build export command (PR #48)";
  const confirmSync = { op: "update", id: "b4", confirmed: true } as const; // Design sync, inside b3

  it("stay as you set them when a meeting lands in the middle of the block", () => {
    const set = apply([{ op: "update", id: "b3", minutes: 120 }]);
    const after = apply([confirmSync], set);
    const pieces = after.blocks.filter((b) => b.summary === EXPORT);
    expect(pieces.map((b) => b.minutes)).toEqual([120, 0]);
    expect(hours(after, EXPORT)).toBe(2);
  });

  it("come out the same whichever you do first, the length or the meeting", () => {
    const confirmed = apply([confirmSync]);
    const row = confirmed.blocks.find((b) => b.id === "b3");
    if (!row) throw new Error("fixture day changed");
    const after = apply(setRowMinutesOps(confirmed, rowKey(row), 120), confirmed);
    expect(hours(after, EXPORT)).toBe(2);
  });

  it("survive a second cut, and one that leaves too little before it to keep", () => {
    const set = apply([{ op: "update", id: "b3", minutes: 120 }]);
    const call = (start: string, end: string) =>
      ({ op: "add", start, end, project: "Acme", summary: "Call" }) as const;
    expect(hours(apply([confirmSync, call("16:00", "16:10")], set), EXPORT)).toBe(2);
    expect(hours(apply([call("14:03", "14:30")], set), EXPORT)).toBe(2);
  });

  it("move to the rest of the row when the block carrying them is covered", () => {
    const cut = apply([confirmSync, { op: "update", id: "b3", minutes: 120 }]);
    const zeroed = apply(
      cut.blocks
        .filter((b) => b.summary === EXPORT && b.id !== "b3")
        .map((b) => ({ op: "update" as const, id: b.id, minutes: 0 })),
      cut,
    );
    const after = apply(
      [{ op: "add", start: "14:00", end: "15:00", project: "Acme", summary: "Call" }],
      zeroed,
    );
    expect(after.blocks.some((b) => b.id === "b3")).toBe(false);
    expect(hours(after, EXPORT)).toBe(2);
  });

  it("aren't lost with a short block when something else is edited", () => {
    const short = apply([
      { op: "add", start: "18:00", end: "18:03", project: "Acme", summary: "Quick fix" },
    ]);
    const id = short.blocks.find((b) => b.summary === "Quick fix")?.id ?? "";
    const set = apply([{ op: "update", id, minutes: 60 }], short);
    expect(hours(apply([confirmSync], set), "Quick fix")).toBe(1);
  });
});

describe("a block cut in two by a meeting", () => {
  it("shares its evidence out instead of counting every prompt twice", () => {
    const before = day.blocks.find((b) => b.id === "b3")?.evidence ?? [];
    const after = apply([{ op: "update", id: "b4", confirmed: true }]);
    const pieces = after.blocks.filter((b) => b.summary === "Build export command (PR #48)");
    expect(pieces).toHaveLength(2);
    expect(before.length).toBeGreaterThan(0);
    const shared = pieces.flatMap((b) => b.evidence);
    expect(shared).toHaveLength(before.length);
    expect(new Set(shared)).toEqual(new Set(before));
  });
});

describe("placing time without a clock time", () => {
  it("uses the first untracked stretch long enough", () => {
    expect(placeTimeOps(day, "Acme API", 60, "Pairing")).toEqual([
      { op: "add", start: "12:15", end: "13:15", project: "Acme API", summary: "Pairing" },
    ]);
  });

  const block = (id: string, start: string, end: string): Block => ({
    id,
    start: new Date(`2026-10-16T${start}+05:30`),
    end: new Date(`2026-10-16T${end}+05:30`),
    project: "acme/api",
    task: "Development",
    summary: `Work ${id}`,
    kind: "work",
    billable: true,
    confirmed: true,
    evidence: [],
  });
  const dayOf = (...blocks: Block[]): Day => ({ ...day, blocks, gaps: [], questions: [] });
  const place = (d: Day, minutes: number) => {
    const ops = placeTimeOps(d, "Acme API", minutes, "Pairing");
    return { ops, after: apply(ops, d) };
  };

  it("goes after the last thing you did when no untracked stretch is long enough", () => {
    const { ops } = place(dayOf(block("b1", "09:00:00", "18:00:00")), 60);
    expect(ops[0]).toMatchObject({ start: "18:00", end: "19:00" });
  });

  it("counts all of it on a day that runs to midnight, without touching other work", () => {
    for (const end of ["23:46:00", "23:46:30", "23:59:59"]) {
      const late = dayOf(block("b1", "13:00:00", "14:00:00"), block("b2", "20:00:00", end));
      const { ops, after } = place(late, 60);
      expect(ops[0]).toMatchObject({ start: "19:00", end: "20:00" });
      expect(hours(after, "Pairing")).toBe(1);
      expect(after.blocks.filter((b) => b.summary !== "Pairing")).toEqual(late.blocks);
    }
  });

  it("fits in front of a day worked straight through to midnight", () => {
    const full = dayOf({
      ...block("b1", "09:00:00", "23:00:00"),
      end: new Date("2026-10-16T18:30Z"),
    });
    const { ops, after } = place(full, 60);
    expect(ops[0]).toMatchObject({ start: "08:00", end: "09:00" });
    expect(hours(after, "Work b1")).toBe(15);
    expect(hours(after, "Pairing")).toBe(1);
  });

  it("ends at 24:00 when it just fits", () => {
    const { ops, after } = place(dayOf(block("b1", "09:00:00", "23:00:00")), 60);
    expect(ops[0]).toMatchObject({ start: "23:00", end: "24:00" });
    expect(hours(after, "Pairing")).toBe(1);
  });

  it("gives nothing when the day has no stretch that long", () => {
    const d = dayOf(block("b1", "09:00:00", "23:46:00"));
    expect(placeTimeOps(d, "Acme API", 10 * 60, "Pairing")).toEqual([]);
  });
});
