# Clockout — spec

> A local-first terminal app that turns your day — coding-agent sessions, git/GitHub activity, and calendar — into a short, ready-to-paste timesheet. You fill gaps and fix entries by voice. It uses the AI subscription you already pay for, not a new API key.

Built for the **#NoHandsChallenge** (WeMakeDevs × Wispr Flow), **Builders track**. Two weeks. Rule: built by voice — requirements and follow-ups are dictated into coding tools via Wispr Flow.

Research behind this spec: [research.md](research.md).

---

## 1. Problem

Filling timesheets means reconstructing the day from memory: which repo, which PR, which meeting, how long. The evidence already exists (AI coding sessions, commits, PRs, calendar) but nothing stitches it together. Result: 15–30 min/week of guessing, and timesheets that are vague or wrong.

Existing trackers don't solve this for developers. They see _which app_ was open, not _what was done_ (Timely, Rize, Toggl). They need weeks of training before drafts are useful, and their AI features are paid add-ons. Agent-log tools stop at tokens and transcripts (ccusage, sniffly). Nothing joins agent sessions, git/GitHub and the calendar into a timesheet, and nothing lets you correct a whole day in plain speech.

## 2. Principles

- **Works with whatever you use.** Any coding agent, any forge, any calendar. Unknown tools plug in through a generic command or JSONL source.
- **Uses what you already pay for.** The AI work runs through your own installed agent CLI (Claude Code, opencode, Pi, …) on your existing subscription. API keys and local models are options, not requirements. Works with no AI at all.
- **Local-first.** Everything is read and stored on your machine. Only short titles go to the AI, never code or full prompts.
- **Voice-first review.** You talk over a drafted day; Clockout proposes the edits; you approve.

## 3. Hackathon constraints

- Judges try it with their own data after `clockout init` (the bundled-fixtures `--demo` day was removed; fixtures live on in the tests).
- Submission needs **one real result**: Clockout generates the timesheet for its own two-week build.
- Bonuses: weekly Wispr usage card (words dictated); build in public with `#NoHandsChallenge`, tag WeMakeDevs + Wispr Flow.

## 4. Form factor

One npm package, `clockout-cli` (bin: `clockout`), Node ≥ 22.12. The bare `clockout` name is taken on npm. The bin is a small loader that says which Node is needed on an older one, instead of the bundle failing to load. A mistyped command says so and suggests the nearest (`today` being the default would otherwise read it as an argument). Dates are today, yesterday, `-N` or a real `YYYY-MM-DD`; a day that hasn't happened yet is refused (an export range may run past today and stops there). A saved day that's damaged, or was written by a newer Clockout, is never rebuilt over: Clockout says which file and what to do.

| Surface                                         | Role                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **TUI** (`clockout`, built with Ink)            | Main surface, clickable ([ADR 0005](adr/0005-clickable-tui.md)). Home: the logo on the day's hours against a daily target, and the chat bar. The day: one card per timesheet row with an editable duration. Setup (ctrl+p) ticks sources and sets the target. |
| **Plain CLI** (`clockout today --md`, `--json`) | Scripting and piping; no interactive UI.                                                                                                                                                                                                                      |
| `clockout mcp` + skill _(stretch)_              | Run Clockout from inside your agent: "fill in yesterday's timesheet". The agent's own model does the AI work.                                                                                                                                                 |
| `clockout serve` _(stretch)_                    | Small local web view of the same data.                                                                                                                                                                                                                        |

Why a TUI and not a web page: the main advantage of a web UI is dragging and resizing blocks, and voice corrections replace that. A TUI matches where developers already are, runs with plain `npx`, and records well for the demo (VHS GIFs). Why Ink and not OpenTUI: OpenTUI needs Bun or Node ≥ 26 with an experimental flag, which breaks `npx` for most people. Ink is what Claude Code uses.

Voice in the terminal: Wispr Flow pastes into Terminal, iTerm2, Ghostty, Warp, kitty and the VS Code terminal. The TUI uses Ink's `usePaste` (bracketed paste) so dictated text is never read as hotkeys, sends every paste to the "say it" bar, strips newlines so a paste never auto-submits, keeps Enter as submit, and shows the "paste last transcript" shortcut as a fallback.

### Review screen

What counts on a timesheet is how long each thing took, not when, so the screen leads with hours.

```
            ▐ c l ◷ c k o u t ▌      ← the band behind the logo fills by project towards the target
                5h 45m of 8h
  ┃ Tell me about your day…  "standup ran to 45 minutes"
  ┃ Today · Fri, Oct 16 ▾                                   Setup

  ← Fri, Oct 16                                           5h 45m of 8h
  ╭──────────────────────────────────────────────────────────────────╮
  │ Fix auth token refresh (PR #87)                     ╭────────╮   │
  │ ● Acme API · Development                          − │ 2h 15m │ + │
  │ Claude Code + GitHub · 17 prompts in 1 session      ╰────────╯   │
  ╰──────────────────────────────────────────────────────────────────╯
  ╭──────────────────────────────────────────────────────────────────╮
  │ ? Design sync                                       ╭────────╮   │
  │ Did you attend “Design sync”? You replied maybe.    │  30m   │   │
  │  Attended   Skipped                                 ╰────────╯   │
  ╰──────────────────────────────────────────────────────────────────╯
  ╭┄ + Add time · 2h 15m short of your 8h day ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
```

- **Home**: the logo on the hours bar, the total, the chat bar. Its date opens a month picker (days with a draft are dotted; Yesterday / Today); its Setup button and ctrl+p open setup.
- **Day**: Enter opens one card per timesheet row (same grouping as the export), in the order the work started. The duration box takes a typed length (`1h 45`, `1:45`, `1.75`); − / + nudge by `round_to`. A length you set is stored on the block (`minutes`) and counts exactly that on the timesheet; times don't move. Ctrl+D or a card's ✕ takes it off the day (its blocks are deleted; Ctrl+Z brings them back). With an ERP set up, a card shows which ERP task it goes to; Ctrl+T or a click on it picks another, for that card alone. Row cards have checkboxes: click them or press Space to select several. Shift-click (or Option/Alt-click) anywhere on a card ticks it; once cards are ticked, it ticks the range from the last one. Option-click is for multiplexers such as herdr, which keep Shift-clicks for their own text selection. Shift+↑↓ ticks a range from the focused card. Clockout asks the terminal to pass Shift-clicks through (XTSHIFTESCAPE), so Ghostty and xterm don't keep them for text selection. A small toolbar then maps all of them to one ERP task (only those cards, not project defaults), copies just their rows, or removes them in one undoable edit; Ctrl+T, Ctrl+Y and Ctrl+D do the same to the selection, otherwise to the focused card/day as before. Esc or **Clear** leaves selection mode. Meetings you haven't confirmed are cards with one-key answers; copying works before they're answered (they're left out, and it says how many), sending waits for them. Gap questions get no card: untracked time only matters if you want hours there, which is what **Add time** is for (project, how long, what; Clockout places it). Its projects, best first: the day's own work, the ones in config (added by hand or named by a rule), the ones mapped to ERP tasks, the last 30 saved days', then under "From <ERP site>" the projects of your ERP tasks (recently used first) when you're signed in; left-out projects, breaks and meetings aren't offered, and names differing only in case are one. **+ New project** (Tab to it or click it; it's where you start when there's nothing to pick) takes a typed name, Enter uses it, and once the time is added the project is saved to config so every day offers it. A project's own `task` is used for time added to it. It shows how far the day is short of the daily target, the same numbers as the header, not the gaps in working hours.
- **Slash commands**: a `/` opens a menu over the chat bar that narrows as you type; ↑↓ choose, Tab fills in, Enter runs, a click runs. `/refresh`, `/connect google`, `/disconnect google` (shown as a proposal first, like saying it; `/connect erp` says the timesheet system is set in config.toml), `/send`, `/copy [md | csv | <your export>]`, `/standup [blockers]`, `/undo`, `/add`, `/today`, `/yesterday`, `/date <day>` (a weekday, `-3` or `2026-10-16`), `/setup [sources | day | ai | projects | erp]`, `/problems`, `/help`, `/quit` (or `/exit`, like ctrl+c). They do what the keys and buttons do, without the AI: text starting with `/` (or a dictated "slash …") never goes to it, and one that can't be read stays in the bar with what's wrong. Plain "refresh" and "connect google" keep working.
- **Problems**: a source or the AI helper that fails never stops the day; it's drafted from the rest and a ⚠ line under the hours bar shows the first problem ("2 problems · GitHub: …"). Clicking it or `/problems` opens every message in full. Each says what's wrong and how to fix it — GitHub: `gh` not installed, not logged in, a token rejected (which one: gh, `GITHUB_TOKEN`, `GH_TOKEN`), SAML SSO, a missing scope, rate limits, no network; Google: the sign-in client (Desktop app, Internal, Testing expiry), the Calendar API off, the calendar box not ticked, a revoked sign-in, no network. The underlying error goes to `~/.local/share/clockout/errors.log` (XDG data dir; tokens redacted, trimmed past 256 KB), and the dialog shows where. A command that fails prints the same message and `Details: <log>`.
- **Corrections**: anything else typed that isn't a length goes to the AI, which returns edit operations; they're shown as a proposal and applied on Enter. Ctrl+Z undoes.
- **Refresh**: corrections are replayed on newer activity when every drafted block is still in place, with everything you did in it and in a row with the same blocks. When they can't be, the day keeps your corrections and says so, with a **Rebuild the day** button. "refresh" (or "rebuild the day", "start over"; no AI needed) in the chat bar does the same: it drafts the day again from the latest activity, after asking first if that drops corrections. `--refresh` does it from the command line.
- **Setup by chat** ([ADR 0007](adr/0007-setup-from-the-chat-bar.md)): the same bar takes settings ("connect google calendar", "leave out my personal project" (an ignore rule), "write descriptions in past tense", "add a Harvest export with hours as h:mm", "my target is 7h30", "send acme/api to the hackathon task", "remember the reader isn't technical"). The AI returns settings operations, shown as a proposal like corrections; on Enter they're applied, validated like config.toml and saved, and the day is drafted again if they affect it. Sign-ins open the browser. The timesheet system's address and token are never settable this way. An ERP task is searched locally and the picker opens if there's more than one match. A pasted private calendar link is handled without the AI; text that looks like a token is refused and nothing is sent. "connect google" and "disconnect google" work without the AI. The last three turns go along, so follow-ups work. `clockout edit "<sentence>"` takes settings the same way, but asks "Save these to config.toml?" before saving them; without a terminal it needs `--yes` and otherwise refuses (edits to the day itself are applied as before, and `--dry-run` saves nothing). What the AI wrote is printed with control characters removed, and settings holding something that looks like a token are refused like edits are.
- **Send**: ctrl+s (or **Send to ERP**) sends the day to the timesheet system; see "Sending the day" below.
- **Window size**: below 60×18 the screen says to make the window bigger; the day stays as it was underneath.
- **Dialogs** (Setup, Problems, Add time, the task picker) open in the middle of the screen, a little above centre, over a plain backdrop that hides the day behind them; a click on the backdrop closes them. Setup is up to 100 columns wide and its body grows with the terminal (8 to 24 rows), one height for every section so it never jumps.
- **Setup**: sections on the left, the chosen one's settings on the right; ↑↓ moves, → or Enter goes into a section, ←→ changes a value, Space or Enter ticks, Esc goes back; everything is clickable too. **Sources**: coding agents (Claude Code opens a searchable page of its projects, each tickable; Pi; Codex; opencode; Antigravity), calendar (Google Calendar signs in; a private feed shows as read-only), code (GitHub); a tool that isn't on this machine is greyed out. **Day**: daily target, working hours, rounding, idle cutoff, time zone. **AI helper**: Auto, each helper installed here, or No AI (with which one Auto uses), the model, and how descriptions are written (starts with Fix / Fixed / Fixing, short / medium / long; **Prompt** opens a page to type or dictate how descriptions should read, Enter saves, Esc leaves it as it was; examples are set by saying them). **Projects**: default task names; your projects and rules (an ignore rule shows as "left out", one with only a name as "added by you"), each with ✕ remove (⌫); an **Add project** field adds one by name; and how to change them in the chat bar ("add a project called Internal"). Task values are visually distinct, project rows have extra breathing room, and helper text stays readable. **ERP**: where days are sent (read-only: the address and token are set by hand in config.toml), which variable to set when the token is missing, and which ERP task each project goes to (✕ forgets one, so it's asked again on the next send). Saved to config.toml as you go.

## 5. Sources

Every source is an adapter that emits `Activity` records.

```ts
interface Source {
  id: string;
  detect(): Promise<Detected | null>; // used by `clockout init`
  collect(range: { from: Date; to: Date }, cfg): AsyncIterable<Activity>;
}

type Activity = {
  source: string; // "claude-code", "github", "calendar", …
  kind: "agent_session" | "prompt" | "commit" | "pr" | "pr_link" | "review" | "meeting" | string;
  start: Date;
  end?: Date;
  actor: "human" | "agent"; // you, or an agent running unattended
  title?: string;
  project?: string;
  repo?: string;
  branch?: string;
  cwd?: string;
  refs?: string[]; // "pr:owner/repo#42", "jira:ABC-123", meeting UID
  sessionId?: string; // the agent session it's from
  thread?: string; // the conversation that session is part of, when an app groups them
  subthread?: boolean; // the session is one an agent started inside that thread
  attendance?: "accepted" | "tentative" | "needs_action" | "declined" | "unknown";
};
```

### Coding agents

Read from local files; nothing to set up. Never read auth or token files. A configured folder that's missing or unreadable, or an opencode database that's there but can't be read (busy, a newer layout), is a failure with a warning, so the day keeps what it saved from that tool; one session file that can't be read is skipped and the rest still count. Titles, branches and repo names from any source are cleaned to one line of plain text (no terminal escape codes or control characters) before they reach the screen or an export.

| Agent                                              | Reads                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | MVP     |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Claude Code                                        | `~/.claude/projects/*/*.jsonl` — `user` prompts you sent = human activity (not ones Claude Code writes itself: `origin.kind` other than `human`, such as task notifications or messages from other sessions, `promptSource: "system"`, compaction summaries), `custom-title` (a name you or the app running it gave the session) or else `ai-title` = title, `cwd` / `gitBranch` on events; `pr-link` = a pull request that came out of the session                                                                                                 | ✓       |
| Codex                                              | `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl` — `event_msg` `user_message` (from about 0.149: `item_completed` with a `UserMessage` item) = human activity (the `user` / `developer` messages sent to the model hold injected context and don't count); `response_item`s = agent work; `cwd` from `session_meta` / `turn_context`, branch and repo from `session_meta.git`. Subagent threads (`thread_source = "subagent"`) are skipped. No title: the `threads` table's title is the whole first prompt. `.jsonl.zst` rollouts aren't read yet | ✓       |
| Antigravity                                        | The CLI's `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`: `USER_INPUT` steps from a `USER_…` source = human activity, `MODEL` steps = agent work, system and error steps ignored; title, workspace folder and subagents (`parent_conversation_id`) from `conversation_summaries.db`. A conversation missing from the index still counts, without a title. The IDE's conversations are opaque protobuf and aren't read (the index lists them, but they have no transcript)                                           | ✓       |
| opencode                                           | `$XDG_DATA_HOME/opencode/opencode.db` (default `~/.local/share`), opencode 2 — `session_v2` has `directory`, `title` (a "New session - …" placeholder counts as none) and `parent_id` (subagent sessions are skipped); `session_message` `user` with text = human activity, `assistant` from `time_created` to `data.time.completed` = agent work, everything else ignored. Only times, types and how a message starts are read. Older layouts (1.x JSON storage, the `session` / `message` tables) aren't read                                     | ✓       |
| Pi                                                 | `$PI_CODING_AGENT_DIR/sessions/*/*.jsonl` (default `~/.pi/agent`) — `session` header has `cwd`; `message` role `user` (with text) and `bashExecution` (a `!` command) = human activity, `assistant` = agent work, `toolResult` ignored; title only from a name you gave the session (`session_info`). No branch in the log                                                                                                                                                                                                                          | ✓       |
| Copilot CLI                                        | `~/.copilot/session-store.db` `sessions`, `turns`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | stretch |
| Gemini CLI, Goose, Crush, Amp, Kiro, Cline, Cursor | see RESEARCH.md                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | later   |
| Anything else                                      | `command` / `jsonl` source, or a hook that appends to Clockout's JSONL                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | later   |

Messages T3 Code sends in your place to the agents it runs (from another thread's agent or a scheduled task, handed-out work coming back, news of a watched pull request, a turn picked up after a restart) are recognised by how they start and don't count as yours in Claude Code, Codex and opencode sessions, unless Claude Code's log says you typed it. A message sent in your place starts an agent turn of its own, so the time until its reply isn't yours either.

T3 Code also says which sessions are one task ([ADR 0014](adr/0014-one-conversation-is-one-piece-of-work.md)): `$T3CODE_HOME` (default `~/.t3`) `/userdata/statev2.sqlite` is read, read-only, for each session's thread, the thread that started it and their titles, never messages. It isn't a source and needs no setup. A thread's title names a session that has none. When the database is there but can't be read, subthreads show on their own, with a warning.

### Code hosting

| Source             | Reads                                                                                                                                                                                                                                                                                                        | MVP   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| `git`              | `git log --author=<me>` in repos seen in agent `cwd`s + configured roots                                                                                                                                                                                                                                     | later |
| `github`           | `gh auth token` or `GITHUB_TOKEN` → GraphQL (github.com, or `GITHUB_GRAPHQL_URL` for GitHub Enterprise) `contributionsCollection` (PRs and issues opened, reviews with their comments and the PR's branch) and your latest 100 issue and PR comments (a comment on someone else's PR counts as reviewing it) | ✓     |
| GitLab / Bitbucket | via `command` source for now                                                                                                                                                                                                                                                                                 | later |

### Calendar

No single method covers everyone. `clockout init` asks which calendar you use and picks the first method that works:

| Tier | Method                                              | Covers                                                                                          | RSVP                                         | MVP     |
| ---- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------- | ------- |
| 1    | **ICS URL**                                         | Google personal; Google Workspace if your admin allows the secret address; Proton (times only)  | Google: yes (`PARTSTAT`)                     | ✓       |
| 1b   | **Google Calendar API** (`clockout connect google`) | Google accounts whose Workspace admin blocks the secret address; read-only, loopback + PKCE     | Yes (the `self` attendee)                    | ✓       |
| 2    | **OS calendar** — macOS EventKit helper             | Every account added to macOS Calendar: Google, M365 work, Exchange, iCloud. No OAuth, no admin. | Yes                                          | later   |
| 3    | **CalDAV** + app password                           | iCloud, Fastmail, Zoho                                                                          | Yes                                          | stretch |
| 4    | **Microsoft Graph** device-code sign-in             | Outlook.com personal; M365 work only if an admin consents (blocked by default since Nov 2025)   | Yes                                          | stretch |
| 5    | **Times only**                                      | Anything with a feed but no attendee data                                                       | Treated as attended unless you say otherwise | ✓       |

**Hostile or broken invites** can't take the calendar down. The ICS feed is limited to 10 MB. An event that repeats every second or minute, or whose repeat rule can't be read, is skipped on its own and counted in one warning ("Calendar: skipped N events…"); at most 48 instances of one event, and 500 meetings a day, are kept. Google Calendar keeps at most 500 events a day per calendar and warns when it stops.

Windows (Outlook COM) and Linux (khal/vdirsyncer folders) OS stores come later. Paid unified calendar APIs (Nylas, Cronofy) don't fit a free local tool.

### Meetings you record

A calendar says a meeting was planned; a recording says you were there and for how long ([ADR 0010](adr/0010-mcp-as-source-and-destination.md)).

| Source       | Reads                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | When |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `wispr-flow` | Wispr Flow's remote MCP server (`clockout connect wispr`, OAuth with dynamic registration): recorded meetings with title, times, attendees and their calendar event. Needs Notetaker with MCP access. A recording counts as attended for its recorded length and settles that calendar event's attendance question; core keeps one meeting, not two. Summaries show in the card's evidence only, never to the AI or an export; transcripts and dictation history aren't read | ✓    |
- **Which tool it calls**: the tool that lists meetings is found in the server's own `tools/list` (a `list…` name that mentions meetings or recordings, with a time range), never assumed; `tools = { list = "…" }` in the source's config overrides it, and a server without one is named as such with the tools it does have. The range goes in the tool's own argument names (`from`/`to`, `start_time`/`end_time`, …).
- **Which fields it reads**: id, title, start and end (ISO or epoch), attendees (addresses only), the calendar event id, and the summary. Anything else the server sends is ignored.
- **Connecting turns it on**: `clockout connect wispr` adds `[[mcp]] name = "wispr"` and the `[[sources]] type = "wispr-flow"` entry, so nothing else has to be set up; Setup's Sources section signs in the same way and turns it off again.

### Generic

Not built yet; these are how tools without an adapter will plug in.

- **`command`**: runs your command with `CLOCKOUT_FROM` / `CLOCKOUT_TO` env vars and reads JSONL `Activity` from stdout.
- **`jsonl`**: reads a file of `Activity` lines. Any agent with hooks can append to it.
- **OTLP receiver** _(stretch)_: accept OpenTelemetry logs from Claude Code, Codex, Copilot or Gemini CLI on `localhost:4318`.
- **`clockout hooks install`** _(stretch)_: adds Claude Code / Codex / Antigravity hooks that append to Clockout's JSONL. Survives Claude Code deleting transcripts after ~30 days.

## 6. AI backend — bring your own agent

Clockout needs AI for two jobs: one-line summaries per block, and turning spoken corrections into edit operations. Both run through one interface:

```ts
interface LlmBackend {
  id: string;
  detect(): Promise<boolean>; // installed and logged in
  complete(req: { system: string; prompt: string; schema?: JSONSchema }): Promise<unknown>;
}
```

| Backend                | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Structured output    | Status                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code**        | `claude -p --output-format json --json-schema … --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --model haiku --system-prompt-file <0600 file in the temp dir>`, prompt on stdin, empty temp dir                                                                                                                                                                                                                                                                                                                      | Enforced             | ✓ Allowed: your own unmodified `claude` on your own login; Clockout never reads your credentials                                                                                                                                                                                                                                                                                                        |
| **Codex**              | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | —                    | **Removed for now.** `codex exec --sandbox read-only` still gives the model a shell that can read any file, so text planted in a calendar or PR title could pull e.g. `~/.ssh` into a description. Comes back once it can run with its shell, `unified_exec`, apps and plugins off and a stripped environment (plan.md, "Later"). An existing `ai.backend = "codex"` is read as `"auto"` with a warning |
| **opencode**           | `opencode run --standalone --format json --agent clockout`, with the agent (system prompt, `permission: {"*": "deny"}`, model) in `OPENCODE_CONFIG_CONTENT`; `--standalone` so a private server reads it; `XDG_CONFIG_HOME` points at an empty folder in the temp dir so your global opencode config (MCP servers, plugins) isn't merged in, while sign-ins in the data folder still work (a custom provider defined only in your config file isn't seen); the session is deleted afterwards and the opencode source skips Clockout's temp folders | Prompted + validated | ✓ Uses the provider you set up in opencode (its free tier refuses outside opencode itself). A model goes in the agent config: `--model` drops the agent's prompt                                                                                                                                                                                                                                        |
| **Pi**                 | `pi -p --no-session --no-tools --no-extensions --no-skills --no-prompt-templates --no-context-files --no-mcp --no-themes --no-approve --system-prompt …`                                                                                                                                                                                                                                                                                                                                                                                           | Prompted + validated | ✓ Uses the provider you set up in Pi                                                                                                                                                                                                                                                                                                                                                                    |
| **Antigravity**        | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | —                    | **Not supported.** Tried `agy -p --output-format json --json-schema …`: 40 s and ~46k tokens for one block, it tries to run commands, answers empty when they're denied, and saves a conversation the Antigravity source would read back as work. Google's terms also forbid using it "in connection with products not provided by us"                                                                  |
| **GitHub Copilot**     | `copilot -p … --output-format json`, tools off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Prompted + validated | later                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Ollama / LM Studio** | localhost HTTP                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Enforced             | later                                                                                                                                                                                                                                                                                                                                                                                                   |
| **API key**            | Anthropic / OpenAI / Google / OpenRouter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Enforced             | later                                                                                                                                                                                                                                                                                                                                                                                                   |
| **None**               | Titles as descriptions; corrections on the cards and with `/` commands                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | —                    | ✓                                                                                                                                                                                                                                                                                                                                                                                                       |

Auto-detect order (when `backend = "auto"`): Claude Code → opencode → Pi → none. `ai.model` is optional (each helper's default otherwise: haiku for Claude Code, your own default in the rest); a Claude model (`haiku`, `sonnet`, `opus`, `claude-…`) only goes to Claude Code and any other only to the rest, so switching helpers never breaks on a leftover model.

Rules for every CLI backend: run in an empty temp dir with tools off (denied or read-only where there's no switch) and nothing saved; batch the whole day into one call; start the CLI with an allowlisted environment (`extendEnv: false`: PATH, HOME, locale, temp and XDG variables, proxy and certificate settings, and the CLI's own config and provider variables such as `ANTHROPIC_*`, `CLAUDE_*`, `OPENAI_*`, `AWS_*`, `*_API_KEY`), never `GITHUB_TOKEN`, `GH_TOKEN`, any `CLOCKOUT_*` or the variable the timesheet target's `token_env` names; keep system prompts (they hold your remembered notes) off the command line where the CLI can read them from a file (Claude Code does; Pi's `--system-prompt` takes text only, so it still shows in `ps`); validate the output with Zod and ask once more on bad output; show which backend and model were used. Pro/Max-style plans assume normal individual use, so keep calls few and small.

**Without a helper.** Choosing a helper never fails: when the configured one (or, for `auto`, every one) isn't on PATH, Clockout runs without AI and says why — on stderr for commands, as a toast when the review screen opens, and in the chat bar's hint. Typed sentences then get a toast saying what to do (turn it on in Setup, or install and sign in to a helper) and stay in the bar; durations, the cards, `/` commands, export and push all work. `clockout edit` says the same and exits non-zero.

**Errors.** A helper's failure shows the CLI's own words, never its command line (which holds the schema and prompt), plus how to sign in again when that's the problem ("opencode: … run `opencode auth login`."), with anything that looks like a token redacted. Summaries that fail fall back to titles with a warning.

**What you tell it to remember** ([ADR 0011](adr/0011-remember-what-people-say.md)): `memories` in the config, at most 20 short lines, in your own words. They go into the descriptions prompt, the standup prompt and the settings prompt ("remember …" / "forget …" are the `remember` and `forget` settings operations, proposed and confirmed like any other change). A memory that looks like a token or a key is refused; one that's really a setting ("write in past tense", "leave out my dotfiles") becomes that setting instead. Memories are part of the descriptions cache key, so changing them writes the day's descriptions again. They're listed in Setup → AI helper under "Remembered", each removable.

**Checks on what comes back.** Edits are dry-run against the day before they're shown as a proposal; ones that don't fit (ids that aren't there, times that don't work) say "didn't fit this day" instead, with the details in the error log. An answer, or a description, holding something that looks like a token is dropped (the title stays). A project rule's `title` pattern is run against titles other people write, so it is limited to 200 characters and a pattern that can backtrack without end (a repeat inside a repeat such as `(a+)+`, or repeated overlapping alternatives such as `(a|a)*`) is refused when the config is read or a settings operation proposes it. Evidence sent to the helper is redacted the same way.

**Processes.** Each helper runs in its own process group: on the 2-minute timeout, or when Clockout quits (Ctrl+C, a closed terminal, a kill), the helper and anything it started are stopped and its temp folder removed.

**Inside your agent (MCP mode, stretch):** `clockout mcp` exposes `get_day`, `get_blocks`, `apply_edits`, `export`. In Claude Code, Codex, Copilot, opencode, pi or Antigravity you say "clockout: fill in yesterday, the gap after lunch was the design review" and the agent's own model does the work — no subprocess, no credentials.

## 7. Configuration

`clockout init` detects installed agents, `gh` login, git repos and AI CLIs, asks which calendar you use, and writes `~/.config/clockout/config.toml` (respects `$XDG_CONFIG_HOME`).

```toml
[me]
name = "Dev"
emails = ["dev@example.com"]        # matches your ATTENDEE line for RSVP status
git_authors = ["dev@example.com"]
timezone = "Asia/Kolkata"

[day]
working_hours = "09:30-18:30"
idle_cutoff = "20m"
round_to = "15m"
target = "8h"        # hours you aim to log; the review screen fills towards it

# Things you told Clockout to remember (ADR 0011): in every description and standup, max 20.
memories = ["Ticket keys come first", "The reader isn't technical"]

[ai]
backend = "auto"     # auto | claude-code | opencode | pi | none
# model = "haiku"   # optional; each helper's own default otherwise

[descriptions]       # how the AI writes descriptions; without it, titles are used as they are
format = "imperative" # imperative "Fix …" | past "Fixed …" | continuous "Fixing …"
length = "short"     # short (3–8 words) | medium (one sentence) | long (one or two sentences)
instructions = "Lead with the ticket key. Write for a client, no jargon."   # optional prompt, your own words (≤ 2000 characters)
examples = ["ABC-12 Fixed the login redirect loop"]   # optional, up to 5 to match the style of

[[sources]]
type = "claude-code"
exclude = []         # Claude Code project folders to leave out

[[sources]]
type = "pi"          # sessions_dir = "…" to read somewhere other than ~/.pi/agent/sessions

[[sources]]
type = "codex"       # sessions_dir = "…" to read somewhere other than ~/.codex/sessions

[[sources]]
type = "opencode"    # db = "…" to read somewhere other than ~/.local/share/opencode/opencode.db

[[sources]]
type = "antigravity" # dir = "…" to read somewhere other than ~/.gemini/antigravity-cli

[[sources]]
type = "github"

[[sources]]
type = "calendar"
method = "macos"     # ics | macos | caldav | graph
calendars = ["Work"]

[[sources]]
type = "command"
name = "my-tracker"
run = "my-tracker export --json"

[[projects]]
name = "Acme API"
match = { repo = "acme/api", title = "(?i)acme", attendee_domain = "acme.com" }

[[projects]]
name = "Internal Tools"  # only a name: a project you log time to by hand (Add time, the AI)
task = "Tooling"         # optional: its time goes to this task

[[projects]]
name = "dotfiles"    # ignore: leave this project off the day (work, agent turns, meetings)
ignore = true        # without match it's the project with this name; with one, what it matches

# Where `clockout push` and Ctrl+S send the day (ADR 0013): by hand only; never set by chat.
[timesheet]
type = "http"        # http (docs/timesheet-api.md) | command (run = ["my-pms", "--timesheet"])
url = "https://pms.example.com/api/clockout"
token = "…"          # in this file (keep it private), or token_env = "CLOCKOUT_TIMESHEET_TOKEN"

[[timesheet.map]]    # which task a project's rows go to; written when you pick one
project = "Acme API"
erp_task = "TASK-API"
```

## 8. How it works

```
collect → store → resolve projects → blocks → attendance → summarize → review (voice) → export / send
```

1. **Collect** from each configured source for the date range.
2. **Store** as local JSON files (`~/.local/share/clockout/`, [ADR 0003](adr/0003-json-store.md)). Days survive agents deleting their logs; corrections are saved.
3. **Resolve projects**: `[[projects]]` rules → git remote → repo root → `cwd`. A project an `ignore` rule names is dropped before blocks are built, with a note under the day. Ticket keys from branch names. Meetings: links/ticket keys in the description → title rules → attendee domain → past corrections for the same series → AI pick from the project list.
4. **Blocks**: merge activity of the same piece of work; a gap longer than `idle_cutoff` splits a block. A piece of work ([ADR 0014](adr/0014-one-conversation-is-one-piece-of-work.md)) is one conversation in one project: a thread with its subthreads, or a session no app groups, whatever branches it was on; two conversations on one branch are two. A pull request goes with the first conversation to link it, else the one last on its branch in that repo (not a shared one like `develop`), else it's on its own. Kind, task and description are decided once for the piece of work, so all its blocks are one timesheet row. Duration comes from **your** activity (prompts, commits, reviews), not agent runtime. Review blocks: cluster of comment/submit times, plus up to 15 min of reading before the first one where nothing else claims that time. A session in the same repo (or your fork of it) where you try out a PR you reviewed (it ran on the PR's branch, by name or fetched as `pr-2305`, or its title names the PR; `acme/web#7` means that repo's, and a build's or run's number isn't one) is part of the review; answering reviewers on your own PR is part of the work on it. A comment on an issue joins whatever you were doing in that project then, or is its own short block. Calendar wins on overlap. Sessions running side by side: at any moment the one you last prompted wins, and a stretch of switching between them (pieces under 5 min in a row) is shared out by how long each had, one piece each, rather than folded into the first; a lone piece under 5 min joins its neighbour. Round to `round_to`.
5. **Attendance**: accepted → count; tentative / no response → ask; declined → drop; no attendees → count. An event of 10 hours or more (an offsite, a conference, a block over several days) counts only for the day's working hours and is always asked about. Dense prompts or commits during an accepted meeting → ask "skipped or multitasking?". Never drop a meeting silently.
6. **Summarize**: one verb-first line per piece of work, ≤ 8 words by default; `[descriptions]` sets the verb form, the length, your own prompt (`instructions`: who reads the timesheet, what to lead with, words to use or avoid; it follows Clockout's fixed rules, so descriptions still only state facts from the evidence) and examples. AI backend if available, else session title → PR title → commit subject → branch name (the style only applies to the AI's). Shared branches (main, develop, …) and a detached `HEAD` never count as evidence, descriptions don't name branches, and work with nothing else to go on isn't sent to the AI. A style other than the default is part of the summary cache key, so changing it writes them again. The blocks of one piece of work are asked about once, with all their evidence, and share one description, so the wording never splits it into two rows; pieces of work whose evidence reads the same are asked about once too.
7. **Gaps**: unaccounted time inside working hours. A gap of 30 min or more gets a question: 2h or more asks what you were working on and names the work before and after it; a shorter one offers lunch (only when it touches 12:00–15:00), a break, or work. One sentence can fill several gaps ("everything between 12:45 and 16:00 was next-pms"). `--plain` lists blocks, then the timesheet rows, which add up to the header's total.
8. **Review**: type or dictate. The AI returns operations (`add`, `update`, `delete`, `split`, `merge`, `fill_gap`, `clarify`), never a rewritten sheet. Clockout validates them, shows the diff, applies on `y`, and supports undo.
9. **Export**: one row per block with **date, project, task, hours, description** — the fields most timesheet forms ask for. Clipboard, Markdown, CSV, TSV, JSON. A CSV/TSV cell starting with `=`, `+`, `-` or `@` gets a leading `'` so spreadsheets keep it as text (meeting titles can come from anyone); a Markdown row stays on one line, and its cells show titles as text: `![`, `](` and `<` are escaped so a note app never loads a remote image (a tracking beacon) or HTML from a title. Invisible format characters (bidi overrides, zero-width spaces) are dropped from every title, and text from a server (task names, error bodies, OAuth errors) loses escape codes before it reaches the terminal. `export --to D` alone exports that one day; a date together with `--from`/`--to` is refused; `-f` takes any case. Task comes from config rules (by activity kind, e.g. meeting → "Meetings", review → "Code Review", or a default per project) and can be changed by voice.
   **Your own formats** ([ADR 0009](adr/0009-change-clockout-through-config.md)): `[[exports]]` names a format next to the built-in csv, md, tsv and json (those names, and `markdown`, can't be taken). `type` is csv, tsv, markdown, json or text. `columns` lists fields in order (`date`, `project`, `task`, `hours`, `description`, `erp_task`, `erp_task_name`; the ERP task is the row's own pick, else its project's mapping), each with an optional `header` and `format`: dates take a pattern of `yyyy yy MMMM MMM MM M dd d EEEE EEE`, hours `decimal` (with `decimals` 0–4, default 2), `h:mm`, `minutes` or `hm` (`1h 15m`); other fields have no format. Without `columns`, the five standard ones. CSV always has a header line (the header, else the field's name); TSV only when a column names a header; Markdown has a total row under the hours; JSON is an array of objects keyed by header, hours as numbers when decimal or minutes. A text export's `line` fills in `{field}`s (formats from its columns), one line per row; an unknown `{name}` is refused when the config is read. `merge = false` gives one row per block (rounded per block) instead of the same work in one row. The formula guard and one-line cells apply to every CSV/TSV format and can't be turned off. `default = true` (one export at most) is what Ctrl+Y, **Copy sheet**, the selection's **Copy** and a bare `/copy` use; otherwise tab-separated rows. Use them with `clockout export -f <name>` and `/copy <name>`; an unknown name lists the ones there are. The chat bar adds, changes and removes them and sets the default (`export_format`, `remove_export`, `copy_default` settings operations); the AI sees every export format, as they hold nothing private. **Where it goes** ([ADR 0010](adr/0010-mcp-as-source-and-destination.md)): `to = { file = "~/Vault/Daily/{date}.md", append = true }` writes or appends the text to a file (an Obsidian daily note is just Markdown), `to = { mcp = "notion", tool = "append_block", arguments = { content = "{text}" } }` calls one tool on a connected server, and `to = { command = ["my-writer"] }` hands `{ date, format, text }` to a program of yours. `{text}` and `{date}` are the only fields filled in; anything else is refused when the config is read. `clockout export -f <name> --dest` shows the text and where it goes (a file that's there is named as such, and replacing it is a question), writes on a yes, and takes `--dry-run` and `--yes`; `clockout standup --to <name>` sends the standup the same way. Without a terminal, `--yes` is required rather than guessed. With `append = true` the text goes between `<!-- clockout:start -->` and `<!-- clockout:end -->` and that block is replaced next time (a standup has `<!-- clockout:standup:start -->`), so the rest of the note is never touched; a marker counts only as a line of its own, and a `<!-- clockout:` inside the text being written (a meeting title) is broken to `<!-- clockout :` so it can't be taken for one; the note is replaced all at once through a temporary file next to it (keeping its mode, and writing through a symlink to the real file) under a lock per file, so a kill or a full disk can't truncate it and two writers can't lose each other's block; `append = false` means the whole file is Clockout's. A path is only ever set by hand, in the config or in Setup: the AI sees exports without their file paths (and a `command` destination only as "a program on this machine"), an update that leaves `to` out keeps the destination a format already had, and a `command` destination is refused outright. An MCP destination the AI proposes is shown in full in the proposal (server, tool and each argument's template); one on an export that a `[[schedule]]` job uses is refused, since no settings operation can point a job anywhere (ADR 0012). Ctrl+Y stays copy-only.
10. **Send** _(when a timesheet system is set up)_: see below.

### Sending the day

Copy-paste is the step people skip, so Clockout can write the day into the timesheet system itself ([ADR 0006](adr/0006-send-to-timesheet-system.md)).

- **Targets** (`src/targets/`, [ADR 0013](adr/0013-timesheet-systems-speak-one-api.md)): read the day's entries, search tasks, create / update / delete. No ERP is built in. For next-pms, `examples/next-pms.mjs` is a ready `command` target (not part of the package): it calls next-pms's own methods with a Frappe API key kept in a settings file only you can read; [next-pms-setup.md](next-pms-setup.md) sets it up. **http**: any timesheet or PMS system answering Clockout's five-request JSON API ([timesheet-api.md](timesheet-api.md)) with a bearer token. The token is `token = "…"` under `[timesheet]` in config.toml, or the environment variable named by `token_env` (`CLOCKOUT_TIMESHEET_TOKEN` when neither is given); use one of them. `pnpm mock-pms` runs a system for trying it, and the end-to-end tests send to it. **`command`** ([ADR 0009](adr/0009-change-clockout-through-config.md), layer 4): `[timesheet] type = "command"` with `run = ["my-pms", "--timesheet"]` runs your program once per operation with `{ op: "day" | "tasks" | "create" | "update" | "delete", … }` on stdin and reads the API's shapes back ([timesheet-api.md](timesheet-api.md)): no shell (an argument is never run as a command), 60 seconds, its own process group so what it started stops with it, and `{ "error": "…" }` shown as written. Both are set by hand in config.toml only: no settings operation can add, change or point at one, or set, change or read the token, and a proposal that tries is refused. A config with the removed `type = "next-pms"` stops with a message saying what to write instead. _After release:_ `api` and `mcp` targets that map the five operations onto any API or MCP server's tools, drafted by the AI ([ADR 0009](adr/0009-change-clockout-through-config.md)); Harvest, Toggl, Clockify, Jira/Tempo through them.
- **The token**: it may live in config.toml, which is written readable only by you (and its mode is tightened when Clockout saves it), so don't commit or share that file; `token_env` keeps it out of the file instead. It is never shown to the AI (the settings summary holds the system's host and the task mappings only), never printed (not by `--dry-run`, not in errors, which say "the token in config.toml" or the variable's name, and a server that echoes it back has it blanked out) and never written to the error log. There is no sign-in: nothing to connect, refresh or revoke.
- **MCP servers** ([ADR 0010](adr/0010-mcp-as-source-and-destination.md)): `clockout connect <name> <url>` adds `[[mcp]] name, url` to the config and signs in; `clockout connect <name>` signs in again, `clockout disconnect <name>` revokes and forgets the sign-in (the server stays in the config). The client (`src/mcp/`) speaks JSON-RPC over streamable HTTP (`initialize`, `tools/list` following cursors, `tools/call`; JSON or server-sent-event answers; a forgotten session is started again once). A tool's answer is its `structuredContent`, else its text parsed as JSON, else the text; `isError` is that system's error, on one line. Sign-in follows MCP's authorization spec: the server's 401 points to its protected-resource metadata (RFC 9728), which must be about that same server; the authorization server's metadata (RFC 8414, then OpenID discovery) must be https (plain http only on this machine) and offer PKCE S256; Clockout registers itself (RFC 7591) and asks for tokens for that server only (`resource`, RFC 8707). A server that answers without a sign-in needs none. Tokens are kept in `credentials.json` under the server's name, used until shortly before they run out and then refreshed (a rotated refresh token is saved; a refresh starts from what's saved on disk, under the credentials lock, so an open window and a scheduled run never spend the same token). A `credentials.json` that can't be read is reported with its path and never overwritten. a refused refresh asks you to connect again. Connecting lists the server's tools to show it works; names are printed, nothing else the server says. `pnpm mock-mcp` runs a test server.
- **Sign-ins** (Google, MCP servers): the metadata's `issuer` must be the address it was fetched for (RFC 8414 §3.3), and an unsafe `revocation_endpoint` is dropped. Requests that carry a secret (registration, token, refresh, revocation) never follow a redirect and give up after 30 seconds with a message saying so; the loopback listener ignores any callback whose `state` isn't this sign-in's, so nothing else on the machine can cancel it. Before a token goes over plain http (allowed for `localhost`, `127.0.0.1` and `*.localhost`), the host is resolved and must be this machine, or nothing is sent. A reply over 5 MB is refused. The sign-in page is opened with `open`, `xdg-open` or, on Windows, `rundll32 url.dll,FileProtocolHandler` (never a shell), and only for http(s) addresses. Without a tool named in `[[sources]]`, the Wispr Flow source only considers tools named `list_`, `get_`, `search_`, `find_` or `read_`. The error log also redacts the value after `access_token=`, `refresh_token=`, `client_secret=`, `code=`, `Bearer` and `Authorization:` whatever it looks like.
- **Mapping**: a timesheet system needs a task per entry. `[[timesheet.map]]` maps a Clockout project (optionally only one of its tasks) to an ERP task, picked once from a searchable list in the review screen or `clockout push`.
- **Per card**: with an ERP set up, each card shows where it goes (`→ API maintenance`). Clicking that or Ctrl+T opens the same task search. A project's first pick becomes its mapping; once it has one, a different pick holds for that card only, stored on its blocks as `sendTo` through a `send_to` edit (so Ctrl+Z undoes it and it's replayed when the day is rebuilt). The search then offers "Back to <project's task>" first. Checked cards can share one pick: it applies only to those cards and never changes project mappings. `sendTo` wins over the mapping when planning a send; it isn't part of the export.
- **Plan, then apply** (`core/push`, pure): each row finds its ERP entry by (1) what was sent for that row before, (2) what was sent on the same ERP task for a row that's gone (the description changed), (3) an untracked entry with the same task and description (a send whose record was lost). Then: create / update / same / delete (sent before, row gone or set to zero) / blocked (approved, rejected, approved week) / unmapped / theirs (added in the ERP by hand; never touched). Shown before anything is written; Enter or `--yes` applies.
- **Checks**: a day adding up to more than 24 hours isn't sent (fix the hours first). The system's address must be https (plain http only on this machine), checked when the config is read. A 401/403 says the token was refused and where it came from; a 5xx says the system isn't answering; a 404 on a read says there's no timesheet API at the address.
- **Record**: the day's JSON keeps `pushed` (row key → ERP entry id) and `pushedAt`, and keeps them when the day is rebuilt. A create returns no id, so the day is re-read after sending and entries matched by task, hours and description. One failed entry doesn't stop the rest. If the day can't be re-read after sending (the site went down), it says how many were sent and to send again to check; the record is left as it was, and the next send matches what's already there, so nothing is added twice. `push --yes` exits 1 when anything failed or was left out (no task, blocked).
- **What leaves the machine**: date, task id, hours and description per row, to your own timesheet system, only when you confirm.

### Standups

The same evidence that fills the timesheet writes the next morning's standup.

- `clockout standup [date]` prints it and, in a terminal, copies it to the clipboard (`--no-copy` only prints). `/standup` in the chat bar copies today's. The date is the standup's day (today by default); a day that hasn't happened yet is refused. _Planned, before release:_ sending it to an export destination (a daily note).
- **Yesterday**: the previous working day's day (Friday for a Monday, Saturday or Sunday), opened like any day, so with your corrections. One item per timesheet row; unconfirmed meetings and breaks aren't on it. Headed "Yesterday", or the weekday's name when it wasn't the day before.
- **Today**: today's calendar events (later ones too), minus declined ones and those an `ignore` rule leaves out; and, for today's standup only, what's open on GitHub: your 10 most recently updated open PRs (drafts as "Finish", others "Follow up on"), up to 10 PRs waiting for your review, and branches you worked on the previous working day that have no PR of yours, open or recently merged or closed (main, master, develop, dev and trunk never count). GitHub failing is a warning; the standup is written from the rest.
- **Blockers**: only what you say: `--blocker "…"` (repeatable) or the words after `/standup` (split at semicolons). Word for word, never sent to the AI, never guessed; "None" without any.
- **Your format**: `[standup]` with `format` (`bullets`: a list under each heading; `prose`: a sentence or two each), `length` (short: up to 3 items of a few words; medium: up to 5 sentences; long: up to 8), `instructions` (up to 2000 characters) and `examples` (up to 3 standups you wrote). Set in Setup's AI helper section (its own prompt page) or said in the chat bar ("make my standup bullet points", a `standup` settings operation).
- **The AI**: one call with the previous day's rows (kind, project, description, hours), today's meeting titles and times, open and requested PRs (repo, number, title, author), branch names. It returns the Yesterday and Today items only; they're checked against the length, cleaned to plain text, and an item that looks like a secret is dropped. If it fails, or without an AI helper (`--no-ai`), a plain template lists the same facts.

### On a schedule

For the note nobody's watching ([ADR 0012](adr/0012-let-a-scheduler-run-it.md)):

```toml
[[schedule]]
name = "daily-note"
at = "18:30"        # your local clock
day = "today"       # today (fresh, maybe unfinished) or yesterday (done)
kind = "export"     # export, or standup
format = "daily"    # an [[exports]] name with a `to`
allow_open = false  # false: open questions make the run exit 1
```

- `clockout schedule` lists the jobs with the place each writes; `schedule add <name> --at 18:30 --for today -f daily [--kind standup] [--allow-open] [--print]` adds one, shows exactly what it will do, and installs the unit; `schedule remove`, `schedule sync` (after hand edits), `schedule print` (the launchd plist, the systemd units, or a crontab line), `schedule log` (the last runs).
- Adding a job is the confirmation: it writes without asking from then on. That's the one place ADR 0010's "nothing without a yes" is answered once, in full, instead of at 18:30.
- macOS: a launchd user agent; Linux: a systemd **user** timer (with `loginctl enable-linger` for a machine you're logged out of); anywhere else, a printed crontab line and the docs. The unit records the absolute interpreter path and the PATH it was set up with, since neither cron nor launchd reads your shell profile, plus HOME and where your config and data live (`XDG_*`, `CLOCKOUT_CONFIG`). Tokens are never copied from your environment: the unit is a file on disk, and `schedule print` shows it. Values are escaped for the unit's own syntax (systemd `%` and `$`, quotes, backslashes; a line break in one is refused), and a crontab line escapes `%`, sets `PATH`, creates the data folder, and logs under `$XDG_DATA_HOME/clockout`.
- `clockout run <name>` is what the unit calls: it takes a lock (a second run exits 0 saying another has it; credential writes take one too, so two runs can't spend a rotating refresh token twice), skips a day it already wrote (`--again` rewrites), replaces its own marked block in a shared note, records one line in `runs.log`, and exits 1 when nothing was written or the sheet still had open questions (unless `allow_open`). A destination that isn't a file is guarded by the once-a-day rule instead.
- No settings operation can add, change or point a job: like the `command` target, a schedule is a standing write and stays hand-set.

## 9. MVP (must ship)

Shipped in 0.1. What changed on the way is noted; what didn't make it moved to §10.

- [x] Core: collect, JSON store ([ADR 0003](adr/0003-json-store.md), not SQLite), project resolution, blocks, gaps, attendance, heuristic summaries
- [x] Agent sources: Claude Code, Codex, Antigravity (CLI only), opencode, Pi
- [x] `github` (the local `git` source moved to §10)
- [x] Calendar: ICS URL, Google Calendar API, times only when a feed has no attendees (the macOS EventKit helper moved to §10)
- [x] AI backends: Claude Code, opencode, Pi, none (Ollama and API keys moved to §10)
- [x] Edit operations + diff + undo
- [x] Ink TUI review screen with the "say it" bar
- [x] `clockout today | yesterday | day <date>`, `--md`, `--json`; `export --from --to` for a range
- [x] Export: clipboard, Markdown, CSV, TSV, JSON with date, project, task, hours, description
- [x] `clockout init` with auto-detect
- [x] README
- [x] VHS demo GIF (records a real day; the `--demo` command was removed)
- [ ] Demo video

### Before release (added 2026-10-25)

See [plan.md](plan.md) for the order.

- [x] MCP client and sign-in; `[[mcp]]` servers
- [x] `[[exports]]` named formats, by hand or proposed by the AI
- [x] Standups
- [x] Wispr Flow meetings source
- [x] What you tell Clockout to remember (ADR 0011)
- [x] Export destinations: a file (Obsidian), an MCP tool, a program
- [x] `command` target and export
- [x] Scheduled runs: `[[schedule]]`, `clockout schedule`, `clockout run` (ADR 0012)

## 10. Stretch

- `clockout mcp` + skill
- AI backends: Copilot, Ollama / LM Studio, API keys
- Sources: local `git` commits, `command` and `jsonl`, Copilot CLI, Gemini CLI, Goose, Crush; macOS EventKit, CalDAV, Microsoft Graph
- `clockout week`
- `clockout hooks install`, OTLP receiver
- `clockout serve`
- Any timesheet API or MCP server as a mapped target the AI drafts, and presets for Toggl / Harvest / Clockify / Jira ([ADR 0009](adr/0009-change-clockout-through-config.md), after release)
- ~~Saving repeated corrections as rules~~ (shipped as `memories`, [ADR 0011](adr/0011-remember-what-people-say.md))

## 11. Out of scope

- Hosted/cloud version, accounts, sync
- ~~Pushing directly into any timesheet system's API~~ (now in: [ADR 0006](adr/0006-send-to-timesheet-system.md), through the http and command targets since [ADR 0013](adr/0013-timesheet-systems-speak-one-api.md))
- OS-level window/app tracking
- Reading or storing any vendor's login tokens
- Verified Google/Microsoft OAuth apps
- Built-in speech recognition (Wispr Flow handles voice input)

## 12. Stack

See [ADR 0004](adr/0004-toolchain.md) for the toolchain and [docs/plan.md](plan.md) for the day-by-day plan.

- **TypeScript 7 / Node ≥ 22.12**, ESM, pnpm 11, tsdown, vitest, Biome, lefthook
- TUI: `ink` 8 + `ink-text-input`; CLI: `commander`; setup wizard: `@clack/prompts`
- Config: `smol-toml`; validation: `zod`
- Store: JSON files ([ADR 0003](adr/0003-json-store.md)); opencode's and Antigravity's SQLite are read with `node:sqlite` ([ADR 0008](adr/0008-read-agent-sqlite-with-node-sqlite.md))
- Calendar: `node-ical`; the Google Calendar API over `fetch`
- GitHub: `@octokit/graphql`; git and agent CLIs via `execa`
- `clipboardy`, `date-fns` + `@date-fns/tz`
- Tests: synthetic fixture sessions; demo recording: VHS

## 13. Two-week plan

Day by day in [plan.md](plan.md), which replaced the first draft of this table. Built 2026-10-18 to 2026-11-01; on npm since 2026-10-29. What's left for the submission: the demo video, the real result (§15) and the final post.

Weekly: export Wispr usage card; post progress with `#NoHandsChallenge`.

## 14. Open decisions

- Accuracy target for the real result (e.g. within ±15 min/day of a manually kept log)
- ~~Daily hours available for the build~~ (the build is done)
- ~~Whether MCP mode moves into the MVP~~ (no: it stays in §10)

## 15. Success metric (for the submission)

"Clockout logged its own build: N days, X hours across Y tasks, generated in Z seconds per day, with W voice corrections" + time spent on timesheets before vs after.
