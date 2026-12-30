import { workBranch } from "./summarize";
import type { Activity } from "./types";

// Which piece of work each action belongs to (ADR 0014). A conversation with an agent is one
// piece of work: a thread, the subthreads it starts and the pull requests that come out of it,
// whatever branch they were on. Two conversations stay two pieces of work, even on one branch.

export function isReview(a: Activity): boolean {
  return a.kind === "review" || a.kind === "review_comment";
}

/** The conversation an action is part of: its thread, or its session when no app groups them. */
export function conversationOf(a: Activity): string | undefined {
  return a.thread ?? a.sessionId;
}

function prOf(a: Activity): string | undefined {
  return a.refs?.find((r) => r.startsWith("pr:"));
}

/** A repo's own name: "acme/api" and your fork "you/api" hold the same work. */
function repoName(repo: string | undefined): string | undefined {
  return repo?.split("/").pop()?.toLowerCase();
}

/** The PR a branch was fetched into by number: "pr-2305", "pr/2305", "pull/2305/head". */
function prOfBranch(branch: string): string | undefined {
  return /(?:^|\/)(?:pr|pull)[-_/]?(\d+)(?:\/head)?$/i.exec(branch)?.[1];
}

/**
 * PRs a session title names, with the repo if it says: "Verify PR 2305 locally", "Review #2305",
 * "Fix acme/web#7", "github.com/acme/web/pull/7". The number of a build, run or job isn't one.
 */
const PR_IN_TITLE =
  /(?:\bPR\s*#?|(?:([\w.-]{1,100}\/[\w.-]{1,100})\/)?\bpull(?:\s+request)?\s*[#/]?|([\w.-]{1,100}(?:\/[\w.-]{1,100})?)?(?<!\b(?:build|run|job)\s+)#)(\d+)\b/gi;

function prsInTitle(title: string): { repo?: string | undefined; n: string }[] {
  return [...title.matchAll(PR_IN_TITLE)].map((m) => ({
    repo: (m[1] ?? m[2])?.toLowerCase(),
    n: m[3] as string,
  }));
}

/**
 * The piece of work of each of your actions, by a key that's unique within a project. `agents` is
 * what the agents did: their turns, and the pull requests they linked.
 */
export function piecesOfWork(
  human: readonly Activity[],
  agents: readonly Activity[],
): Map<Activity, string> {
  const owners = prOwners(human, agents);
  const reviews = conversationsReviewing(human, agents, owners);
  const ofConversation = (c: string) => reviews.get(c) ?? c;
  const opened = new Set(human.filter((a) => a.kind === "pr").map(prOf));

  const out = new Map<Activity, string>();
  for (const a of human) {
    const pr = prOf(a);
    const yours = pr && (!isReview(a) || opened.has(pr));
    const conversation = conversationOf(a) ?? (yours ? owners.get(pr) : undefined);
    out.set(a, conversation ? ofConversation(conversation) : (pr ?? a.refs?.[0] ?? ""));
  }
  return out;
}

/**
 * The conversation each of your own pull requests came out of: the first one to link it, else
 * the one that was last on its branch. One conversation only, so a second one that also touches
 * the pull request (QA, a release) isn't drawn into it.
 */
function prOwners(human: readonly Activity[], agents: readonly Activity[]): Map<string, string> {
  const owners = new Map<string, string>();
  const byTime = [...human, ...agents].sort((a, b) => a.start.getTime() - b.start.getTime());
  for (const a of byTime) {
    const [pr, conversation] = [prOf(a), conversationOf(a)];
    if (a.kind === "pr_link" && pr && conversation && !owners.has(pr)) owners.set(pr, conversation);
  }
  const lastOn = new Map<string, string>();
  for (const a of byTime) {
    const branch = workBranch(a.branch);
    if (!branch) continue;
    const key = `${a.project} ${repoName(a.repo)} ${branch}`;
    const [pr, conversation] = [prOf(a), conversationOf(a)];
    if (conversation) lastOn.set(key, conversation);
    else if (pr && !isReview(a) && !owners.has(pr)) {
      const last = lastOn.get(key);
      if (last) owners.set(pr, last);
    }
  }
  return owners;
}

/**
 * Conversations where you tried out a pull request you reviewed, and which: one that ran on its
 * branch (under its own name, or fetched as "pr-2305") or whose title names it. One that opened a
 * pull request of its own isn't a review, whatever else it looked at.
 */
function conversationsReviewing(
  human: readonly Activity[],
  agents: readonly Activity[],
  owners: ReadonlyMap<string, string>,
): Map<string, string> {
  const reviewed = human.filter(isReview).flatMap((a) => {
    const ref = prOf(a);
    if (!ref) return [];
    const [repo, n] = ref.slice("pr:".length).split("#") as [string, string];
    const branch = workBranch(a.branch);
    return [{ project: a.project, repo: repo.toLowerCase(), ref, branch, n }];
  });
  const opened = new Set(
    human.flatMap((a) => (a.kind === "pr" ? [owners.get(prOf(a) ?? "")] : [])),
  );
  const out = new Map<string, string>();
  for (const a of [...human, ...agents]) {
    const conversation = conversationOf(a);
    if (!conversation || opened.has(conversation)) continue;
    const here = (r: { repo: string }) => !a.repo || repoName(a.repo) === repoName(r.repo);
    const named = prsInTitle(a.title ?? "");
    const tried = reviewed.filter(
      (r) =>
        r.project === a.project &&
        ((a.branch && here(r) && (r.branch === a.branch || r.n === prOfBranch(a.branch))) ||
          named.some(
            ({ repo, n }) =>
              n === r.n && (repo ? repo === r.repo || repo === repoName(r.repo) : here(r)),
          )),
    );
    // A repo of the same name can be your fork, but its own comes first.
    const pr = tried.find((r) => r.repo === a.repo?.toLowerCase()) ?? tried[0];
    if (pr) out.set(conversation, pr.ref);
  }
  return out;
}
