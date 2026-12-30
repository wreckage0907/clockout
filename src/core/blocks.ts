import { type Config, durationMinutes } from "../config/schema";
import { ignoredBy, resolveProject, ruleTask } from "./projects";
import { heuristicSummary } from "./summarize";
import { atLocalTime, dayRange, formatDuration, localTime, MINUTE, minutesBetween } from "./time";
import type { Activity, Block, Day, Gap, Question } from "./types";
import { conversationOf, isReview, piecesOfWork } from "./work";

/** Reading the agent's reply, or the time after a review comment, before the next action. */
const TAIL = 5 * MINUTE;
/** Reading a pull request before your first comment or verdict on it. */
const REVIEW_READ = 15 * MINUTE;
/** Slivers shorter than this are folded into the neighbouring block. */
const SLIVER = 5 * MINUTE;
/** Gaps at least this long get a question. */
export const ASK_GAP_MINUTES = 30;
const ASK_GAP = ASK_GAP_MINUTES * MINUTE;
/** Gaps at least this long are never just lunch: the question asks what the work was. */
const LONG_GAP_MINUTES = 120;
/** Local times a gap has to touch for lunch to be a likely answer. */
const LUNCH = ["12:00", "15:00"] as const;
/** Events at least this long aren't taken as attended without asking. */
const LONG_EVENT = 10 * 60 * MINUTE;
/** This many of your actions during an accepted meeting suggest you skipped it. */
const BUSY_IN_MEETING = 2;

interface Span {
  /** The piece of work it's part of; one piece can have several spans a day. */
  work: string;
  project: string;
  start: number;
  end: number;
  events: Activity[];
}

interface Piece {
  span: Span;
  start: number;
  end: number;
}

/** Turns one local day's activities into blocks, gaps and questions. Pure. */
export function buildDay(date: string, activities: readonly Activity[], config: Config): Day {
  const tz = config.me.timezone;
  const range = dayRange(date, tz);
  const [from, to] = [range.from.getTime(), range.to.getTime()];
  const idle = durationMinutes(config.day.idle_cutoff) * MINUTE;
  const notes: string[] = [];
  const questions: Omit<Question, "id">[] = [];

  const ignored = new Set<string>();
  const acts = activities
    .filter((a) => {
      const s = a.start.getTime();
      const e = a.end?.getTime() ?? s;
      return a.kind === "meeting" ? s < to && e > from : s >= from && s < to;
    })
    .map((a) => ({ ...a, project: resolveProject(a, config.projects) }))
    .filter((a) => {
      const rule = ignoredBy(a.project, config.projects);
      if (rule) ignored.add(rule);
      return !rule;
    });
  if (ignored.size) notes.push(`Left out ${[...ignored].join(", ")}: your project rules ignore it`);

  // Meetings
  // An event of 10 hours or more (an offsite, a conference, a block over several days) isn't a
  // meeting you sat in around the clock: only its part in working hours counts, and it's asked about.
  const [whFrom, whTo] = config.day.working_hours.split("-") as [string, string];
  const [workFrom, workTo] = [atLocalTime(date, whFrom, tz), atLocalTime(date, whTo, tz)];
  const long = new Set<Activity>();
  const meetings = dedupeMeetings(acts.filter((a) => a.kind === "meeting" && a.end)).flatMap(
    (m) => {
      if ((m.end?.getTime() ?? 0) - m.start.getTime() < LONG_EVENT) return [m];
      const start = new Date(Math.max(m.start.getTime(), workFrom.getTime()));
      const end = new Date(Math.min(m.end?.getTime() ?? 0, workTo.getTime()));
      if (end <= start) return [];
      const clipped = { ...m, start, end };
      long.add(clipped);
      return [clipped];
    },
  );
  const declined = meetings.filter((m) => m.attendance === "declined");
  if (declined.length) {
    notes.push(
      `Left out ${declined.length} declined meeting${declined.length === 1 ? "" : "s"}: ${declined
        .map((m) => m.title)
        .join(", ")}`,
    );
  }
  // Of overlapping accepted meetings only the earliest counts; the others are asked about.
  const attended: Activity[] = [];
  const doubleBooked: { m: Activity; other: Activity }[] = [];
  for (const m of meetings
    .filter((x) => x.attendance === "accepted" && !long.has(x))
    .sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const other = attended.find((o) => (o.end?.getTime() ?? 0) > m.start.getTime());
    if (other) doubleBooked.push({ m, other });
    else attended.push(m);
  }
  const unsure = [
    ...meetings.filter(
      (m) => (m.attendance !== "accepted" || long.has(m)) && m.attendance !== "declined",
    ),
    ...doubleBooked.map((d) => d.m),
  ];

  // Work: your actions → spans per piece of work → non-overlapping pieces
  const human = acts
    .filter((a) => a.actor === "human" && a.kind !== "meeting")
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const turns = acts.filter((a) => a.kind === "agent_turn");
  const works = piecesOfWork(
    human,
    acts.filter((a) => a.actor === "agent"),
  );
  const spans = buildSpans(human, turns, idle, works);
  let pieces = foldSlivers(resolveOverlaps(spans));

  // Accepted meetings win over work; note when you were busy during one.
  for (const m of attended) {
    const [ms, me] = [m.start.getTime(), m.end?.getTime() ?? m.start.getTime()];
    const busy = human.filter((h) => h.start.getTime() >= ms && h.start.getTime() < me);
    if (busy.length >= BUSY_IN_MEETING) {
      questions.push({
        kind: "attendance",
        text: `You were active in ${busy[0]?.project} during "${m.title}" (${span(m, tz)}). Did you attend, or skip it?`,
        blockId: meetingKey(m),
      });
    }
    pieces = pieces.flatMap((p) => subtract(p, ms, me));
  }
  // A reply can run past midnight, and the reading before a review start before it. Cut last, so
  // what's left of a piece isn't taken for a sliver.
  pieces = pieces
    .map((p) => ({ ...p, start: Math.max(p.start, from), end: Math.min(p.end, to) }))
    .filter((p) => p.end > p.start);

  for (const m of unsure) {
    const overlapping = pieces.find(
      (p) => p.start < (m.end?.getTime() ?? 0) && p.end > m.start.getTime(),
    );
    const working = overlapping ? ` You were working on ${overlapping.span.project} then.` : "";
    const clash = doubleBooked.find((d) => d.m === m);
    if (long.has(m)) {
      questions.push({
        kind: "attendance",
        text: `"${m.title}" is a long event; it's counted for your working hours (${span(m, tz)}). Were you at it all that time?${working}`,
        blockId: meetingKey(m),
      });
    } else if (clash) {
      questions.push({
        kind: "overlap",
        text: `"${m.title}" (${span(m, tz)}) overlaps "${clash.other.title}" (${span(clash.other, tz)}). Did you attend it too?`,
        blockId: meetingKey(m),
      });
    } else if (!m.attendees?.length) {
      questions.push({
        kind: "attendance",
        text: `Was "${m.title}" (${span(m, tz)}) work? It's a block on your own calendar.${working}`,
        blockId: meetingKey(m),
      });
    } else {
      const why = m.attendance === "tentative" ? "You replied maybe." : "You didn't reply.";
      questions.push({
        kind: "attendance",
        text: `Did you attend "${m.title}" (${span(m, tz)})? ${why}${working}`,
        blockId: meetingKey(m),
      });
    }
  }

  // Blocks. What the work was is said once for the whole piece of work, from all its evidence,
  // so its stretches of time make one timesheet row.
  const blocks: Block[] = [];
  const byWork = new Map<string, Piece[]>();
  for (const p of pieces) byWork.set(p.span.work, [...(byWork.get(p.span.work) ?? []), p]);
  for (const own of byWork.values()) {
    const evidence = evidenceByPiece(own, spans, turns);
    const all = [...evidence.values()].flat();
    // Someone else's PR: its comments and verdict, and trying it out on its branch.
    const kind = all.some(isReview) && !all.some((e) => e.kind === "pr") ? "review" : "work";
    const { project } = (own[0] as Piece).span;
    const task =
      kind === "review"
        ? config.tasks.review
        : (ruleTask(all[0] as Activity, config.projects) ?? config.tasks.work);
    const summary = heuristicSummary({ kind, evidence: all, project });
    for (const [p, found] of evidence) {
      blocks.push({
        id: "",
        work: p.span.work,
        kind,
        start: new Date(p.start),
        end: new Date(p.end),
        project,
        task,
        summary,
        billable: true,
        confirmed: true,
        evidence: found,
      });
    }
  }
  for (const m of [...attended, ...unsure]) {
    blocks.push(
      finish(
        {
          kind: "meeting",
          start: new Date(Math.max(m.start.getTime(), from)),
          end: new Date(Math.min(m.end?.getTime() ?? to, to)),
          project: m.project ?? resolveProject(m, config.projects),
          task: ruleTask(m, config.projects) ?? config.tasks.meeting,
          billable: true,
          confirmed: attended.includes(m),
          evidence: [m],
        },
        meetingKey(m),
      ),
    );
  }
  blocks.sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime());

  // Stable ids, and questions pointing at them
  const idByKey = new Map<string, string>();
  const keyed = blocks as (Block & { key?: string })[];
  keyed.forEach((b, i) => {
    b.id = `b${i + 1}`;
    if (b.key) idByKey.set(b.key, b.id);
    delete b.key;
  });

  // Gaps inside working hours
  const gaps = computeGaps(date, blocks, config);
  for (const g of gaps) {
    if (g.end.getTime() - g.start.getTime() < ASK_GAP) continue;
    const agent = agentDuring(turns, g.start.getTime(), g.end.getTime());
    questions.push({
      kind: "gap",
      text: agent
        ? `Nothing from you ${localTime(g.start, tz)}–${localTime(g.end, tz)}, but an agent was working in ${agent.project} for ${Math.round(agent.minutes)} min. Were you on it, or away?`
        : gapQuestionText(g, tz, blocks),
      gapId: g.id,
    });
  }

  return {
    date,
    timezone: tz,
    blocks,
    gaps,
    questions: questions.map((q, i) => {
      const out: Question = { ...q, id: `q${i + 1}` };
      if (q.blockId) {
        const id = idByKey.get(q.blockId);
        if (id) out.blockId = id;
        else delete out.blockId;
      }
      return out;
    }),
    notes,
  };
}

/**
 * What each stretch of a piece of work is made of: your actions, and the agents' turns in its
 * conversation then. An action whose moment went to something else (a sliver, a meeting) stays
 * with the nearest stretch, so a pull request opened just then is still named.
 */
function evidenceByPiece(
  pieces: Piece[],
  spans: Span[],
  turns: Activity[],
): Map<Piece, Activity[]> {
  const { work, project } = (pieces[0] as Piece).span;
  const events = spans.filter((s) => s.work === work).flatMap((s) => s.events);
  const conversations = new Set(events.map(conversationOf));
  const during = (p: Piece, a: Activity) =>
    a.start.getTime() >= p.start && a.start.getTime() < p.end;
  const distance = (p: Piece, a: Activity) =>
    Math.max(p.start - a.start.getTime(), a.start.getTime() - p.end, 0);
  const out = new Map<Piece, Activity[]>(pieces.map((p) => [p, []]));
  for (const e of events) {
    const nearest = pieces.reduce((best, p) => (distance(p, e) < distance(best, e) ? p : best));
    out.get(nearest)?.push(e);
  }
  for (const [p, found] of out) {
    found.push(
      ...turns.filter(
        (t) => t.project === project && conversations.has(conversationOf(t)) && during(p, t),
      ),
    );
  }
  return out;
}

/**
 * Each action claims time until the agent's reply is read (capped at the idle cutoff); a review
 * also claims the reading before it, where nothing else does. A comment on an issue joins
 * whatever you were doing in that project just then.
 */
function buildSpans(
  human: Activity[],
  turns: Activity[],
  idle: number,
  works: Map<Activity, string>,
): Span[] {
  const byKey = new Map<string, Span[]>();
  for (const h of human) {
    const t = h.start.getTime();
    let end = t + TAIL;
    if (h.kind === "prompt" && h.sessionId) {
      const reply = turns.find((x) => x.sessionId === h.sessionId && x.start.getTime() >= t);
      if (reply?.end && !reply.unprompted) end = Math.max(end, reply.end.getTime() + TAIL);
    }
    end = Math.min(end, t + idle);
    const project = h.project ?? "Unsorted";
    if ((h.kind === "issue" || h.kind === "comment") && !h.branch) {
      const open = [...byKey.values()]
        .flat()
        .filter((s) => s.project === project && t - s.end <= idle)
        .sort((a, b) => lastTouched(b) - lastTouched(a))[0];
      if (open) {
        open.end = Math.max(open.end, end);
        open.events.push(h);
        continue;
      }
    }
    const key = `${project}|${works.get(h) ?? ""}`;
    const list = byKey.get(key) ?? [];
    const last = list.at(-1);
    if (last && t - last.end <= idle) {
      last.end = Math.max(last.end, end);
      last.events.push(h);
    } else {
      const start = isReview(h) ? t - Math.min(REVIEW_READ, idle) : t;
      list.push({ work: key, project, start, end, events: [h] });
    }
    byKey.set(key, list);
  }
  return [...byKey.values()].flat();
}

function lastTouched(s: Span): number {
  return (s.events.at(-1) as Activity).start.getTime();
}

/** Where spans overlap, time goes to whichever you touched most recently. */
function resolveOverlaps(spans: Span[]): Piece[] {
  const points = [
    ...new Set(spans.flatMap((s) => [s.start, s.end, ...s.events.map((e) => e.start.getTime())])),
  ].sort((a, b) => a - b);
  const pieces: Piece[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p, q] = [points[i] as number, points[i + 1] as number];
    const covering = spans.filter((s) => s.start <= p && s.end >= q);
    if (covering.length === 0) continue;
    let winner = covering[0] as Span;
    let latest = -Infinity;
    for (const s of covering) {
      for (const e of s.events) {
        const t = e.start.getTime();
        if (t <= p && t > latest) [winner, latest] = [s, t];
      }
    }
    const prev = pieces.at(-1);
    if (prev && prev.span === winner && prev.end === p) prev.end = q;
    else pieces.push({ span: winner, start: p, end: q });
  }
  return pieces;
}

/**
 * A lone sliver joins the block next to it. A run of slivers is switching back and forth between
 * sessions running side by side: each gets its share of that stretch as one piece, in the order
 * they came up, so none takes the whole stretch.
 */
function foldSlivers(pieces: Piece[]): Piece[] {
  const short = (p: Piece) => p.end - p.start < SLIVER;
  const out: Piece[] = [];
  for (let i = 0; i < pieces.length; ) {
    const p = pieces[i] as Piece;
    let j = i + 1;
    if (short(p))
      while (
        j < pieces.length &&
        short(pieces[j] as Piece) &&
        pieces[j]?.start === pieces[j - 1]?.end
      )
        j++;
    if (j - i > 1) out.push(...shared(pieces.slice(i, j)));
    else out.push({ ...p });
    i = j;
  }
  const folded: Piece[] = [];
  for (const p of out) {
    const prev = folded.at(-1);
    const touching = prev && prev.end === p.start;
    if (touching && prev.span === p.span) prev.end = p.end;
    else if (touching && short(p) && !short(prev)) prev.end = p.end;
    else if (touching && short(prev)) folded[folded.length - 1] = { ...p, start: prev.start };
    else folded.push({ ...p });
  }
  return folded;
}

/** One piece per span over the run's time, each as long as its slivers added up. */
function shared(run: Piece[]): Piece[] {
  const total = new Map<Span, number>();
  for (const p of run) total.set(p.span, (total.get(p.span) ?? 0) + p.end - p.start);
  let at = (run[0] as Piece).start;
  return [...total].map(([span, ms]) => {
    const piece = { span, start: at, end: at + ms };
    at += ms;
    return piece;
  });
}

function subtract(p: Piece, ms: number, me: number): Piece[] {
  if (me <= p.start || ms >= p.end) return [p];
  const out: Piece[] = [];
  if (ms - p.start >= SLIVER) out.push({ ...p, end: ms });
  if (p.end - me >= SLIVER) out.push({ ...p, start: me });
  return out;
}

/** Unaccounted stretches of at least `round_to` inside working hours, numbered g1, g2, … */
export function computeGaps(date: string, blocks: readonly Block[], config: Config): Gap[] {
  const tz = config.me.timezone;
  const step = durationMinutes(config.day.round_to) * MINUTE;
  const [whFrom, whTo] = config.day.working_hours.split("-") as [string, string];
  const end = atLocalTime(date, whTo, tz).getTime();
  let cursor = atLocalTime(date, whFrom, tz).getTime();
  const gaps: Gap[] = [];
  const sorted = [...blocks].sort((a, b) => a.start.getTime() - b.start.getTime());
  for (const b of sorted) {
    const [bs, be] = [b.start.getTime(), b.end.getTime()];
    if (Math.min(bs, end) - cursor >= step) {
      gaps.push({
        id: `g${gaps.length + 1}`,
        start: new Date(cursor),
        end: new Date(Math.min(bs, end)),
      });
    }
    cursor = Math.max(cursor, be);
  }
  if (end - cursor >= step) {
    gaps.push({ id: `g${gaps.length + 1}`, start: new Date(cursor), end: new Date(end) });
  }
  return gaps;
}

/**
 * What to ask about a gap. A long one asks what you were working on, naming the work around it;
 * a short one offers a break (lunch only around midday) or work.
 */
export function gapQuestionText(g: Gap, tz: string, blocks: readonly Block[] = []): string {
  const [from, to] = [localTime(g.start, tz), localTime(g.end, tz)];
  const minutes = minutesBetween(g.start, g.end);
  if (minutes >= LONG_GAP_MINUTES) {
    const work = blocks.filter((b) => b.kind !== "meeting" && b.billable);
    const before = work.filter((b) => b.end <= g.start).at(-1)?.project;
    const after = work.find((b) => b.start >= g.end)?.project;
    const around =
      before && before === after
        ? ` You were on ${before} before and after.`
        : before && after
          ? ` You were on ${before} before it and ${after} after.`
          : before
            ? ` You were on ${before} before it.`
            : after
              ? ` You were on ${after} after it.`
              : "";
    return `Nothing recorded ${from}–${to} (${formatDuration(minutes)}). What were you working on?${around}`;
  }
  const lunch = from < LUNCH[1] && to > LUNCH[0];
  return `Nothing recorded ${from}–${to}. ${lunch ? "Lunch, a break, or work?" : "A break, or work?"}`;
}

/** The project an agent spent most time in during [from, to), if it ran for at least a third of it. */
function agentDuring(
  turns: Activity[],
  from: number,
  to: number,
): { project: string; minutes: number } | null {
  const byProject = new Map<string, number>();
  for (const t of turns) {
    const overlap = Math.min(t.end?.getTime() ?? 0, to) - Math.max(t.start.getTime(), from);
    if (overlap > 0 && t.project)
      byProject.set(t.project, (byProject.get(t.project) ?? 0) + overlap);
  }
  const [project, ms] = [...byProject].sort((a, b) => b[1] - a[1])[0] ?? [];
  return project && ms && ms >= (to - from) / 3 ? { project, minutes: ms / MINUTE } : null;
}

/** The same event can arrive from two calendars; keep one per event and start time. */
function dedupeMeetings(meetings: Activity[]): Activity[] {
  const seen = new Map<string, Activity>();
  for (const m of meetWithRecordings(meetings))
    seen.set(meetingKey(m), seen.get(meetingKey(m)) ?? m);
  return [...seen.values()];
}

/**
 * A meeting you recorded and the same event from a calendar are one meeting: the calendar's
 * title, the recording's times, and no question about whether you went (ADR 0010). A recording
 * with no calendar event stays a meeting of its own.
 */
export function meetWithRecordings(meetings: Activity[]): Activity[] {
  const recorded = meetings.filter((m) => m.recorded);
  if (recorded.length === 0) return meetings;
  const calendar = meetings.filter((m) => !m.recorded);
  const paired = new Set<Activity>();
  const out: Activity[] = [];
  for (const r of recorded) {
    const event = r.refs?.find((x) => x.startsWith("event:"));
    const other = event
      ? calendar.find((c) => !paired.has(c) && c.refs?.includes(event) && overlaps(c, r))
      : undefined;
    if (!other) {
      out.push(r);
      continue;
    }
    paired.add(other);
    out.push({
      ...r,
      title: other.title ?? r.title,
      project: other.project ?? r.project,
      attendance: "accepted",
      attendees: [...new Set([...(other.attendees ?? []), ...(r.attendees ?? [])])].sort(),
      refs: [...new Set([...(other.refs ?? []), ...(r.refs ?? [])])],
    });
  }
  return [...out, ...calendar.filter((c) => !paired.has(c))];
}

function overlaps(a: Activity, b: Activity): boolean {
  return a.start.getTime() < (b.end?.getTime() ?? 0) && (a.end?.getTime() ?? 0) > b.start.getTime();
}

function meetingKey(m: Activity): string {
  return `meeting|${m.refs?.[0] ?? m.title}|${m.start.getTime()}`;
}

function span(a: Activity, tz: string): string {
  return `${localTime(a.start, tz)}–${a.end ? localTime(a.end, tz) : "?"}`;
}

function finish(b: Omit<Block, "id" | "summary">, key: string): Block & { key: string } {
  return { ...b, id: "", summary: heuristicSummary(b), key };
}
