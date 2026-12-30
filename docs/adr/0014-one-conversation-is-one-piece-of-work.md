# 0014. One conversation is one piece of work

Status: accepted (2026-12-30)

## Context

Clockout decided what belongs together by branch: blocks were merged on the same project and branch or pull request, and every block was then described on its own. That fitted one session per branch. It doesn't fit how agents are used now:

- An app like T3 Code runs a task as a thread that hands parts of it to subthreads (a review, a test run, a second model). Each is a session of its own, in Claude Code, Codex or opencode, often on another branch or on none. One task became five or more timesheet rows.
- Threads often share one checkout. Unrelated work then sits on the same branch at the same time, and a branch switch made in one thread shows up in all of them. Merging by branch put different tasks in one row, under one of their names.
- One session changes branch as it goes (`develop`, then `fix/…`, then a detached `HEAD`), which split it.

Two things name the task better than a branch does. T3 Code's own database says which thread each session belongs to and which thread started it. Claude Code's log links the pull requests a session opened or worked on (`pr-link`).

## Decision

- **A conversation is one piece of work, and one timesheet row**: a thread with all its subthreads, or the session when no app groups it. The branch doesn't matter, either way: one conversation on three branches is one row, and two conversations on one branch are two. In two projects it's a row in each.
- **A pull request belongs to one conversation**: the first one to link it, else the one that was last on its branch, in that repo and project, when you opened or commented on it. Answering a reviewer on it is part of that work, though GitHub calls it a review. Shared branches (main, develop, …) don't connect anything. A later conversation that touches the same pull request (QA, a release) stays its own.
- **Someone else's pull request** you reviewed takes in the conversations where you tried it out, as before, except one that opened a pull request of its own. That's one on its branch or with its number in the title, in its repo or one of the same name (your fork); a title that names a repo (`acme/web#7`) means that one.
- **What the work was is decided once per piece of work**, from all its evidence: kind, task and description are the same for all its blocks, so they add up to one row. The AI is asked once per piece of work, not once per block. A thread's own title goes before its subthreads'. Two pieces of work that end up with the same project, task and description are still one row, as nothing on a timesheet could tell them apart.
- **The rules for counting time stay, and now apply per conversation.** Only what you typed counts, a pause shorter than `idle_cutoff` counts when you come back to the same piece of work, and between conversations running side by side the one you touched last wins. So a pause between a thread and its subthread now counts whatever branch each is on, and one between two conversations on the same branch no longer does. Each row is rounded on its own, as before.
- **What an app or another agent sent in your place isn't yours.** It starts a turn of its own, so the reply to it isn't read as the reply to you. Where the log doesn't say who wrote a message, how it starts does (T3 Code's fixed openings). For opencode that means reading the first characters of messages, one more thing than [ADR 0008](0008-read-agent-sqlite-with-node-sqlite.md) allows; they're compared and dropped, never kept, shown or sent to an AI.
- **T3 Code's database is read under the rules of [ADR 0008](0008-read-agent-sqlite-with-node-sqlite.md)**: read-only, with `node:sqlite`, and only ids, titles and which thread started which; never messages. It isn't a source: it adds no activity and has nothing to set up. It's only opened on a day that has agent sessions. A thread's title names a session that has none.
- A thread you **fork** yourself is a new piece of work. Only threads an agent started for another count as subthreads.
- When the database is there but can't be read, each session is its own piece of work, and the day says so.

## Consequences

- A day with many separate small threads has more rows than before, not fewer: they used to disappear into whatever else was on the branch. Merging them is a correction ("merge the two login entries").
- Two sessions about one task that no app connects are two rows, even on one branch.
- T3 Code can change its database at any time. Then subthreads show on their own again, with a warning, and nothing else breaks.
- Another app that groups sessions needs one function: session id → thread.
- Days you corrected keep their corrections: they're only replayed on the new grouping when every block still holds everything you did in it and the same blocks share a row, otherwise the day stays as you left it and says so. A day you didn't correct is grouped the new way the next time it's opened, so sending it again can propose changes to entries already sent (ADR 0006 shows them before anything is written).
