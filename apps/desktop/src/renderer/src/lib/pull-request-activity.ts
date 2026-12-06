import type { PullRequestActivity, PullRequestCheck, PullRequestCheckState, PullRequestCommit, PullRequestVerdict } from "@openorc/protocol";

/** One line of a pull request's activity. A run of commits with nothing said between them is one line. */
export type ActivityEntry =
  | { kind: "commits"; id: string; who: string; at: number; commits: PullRequestCommit[] }
  | { kind: "comment"; id: string; who: string; at: number; body: string }
  | { kind: "review"; id: string; who: string; at: number; verdict: PullRequestVerdict; body: string }
  | { kind: "merged"; id: string; who: string | null; at: number };

/** What happened on a pull request, oldest first: its commits, what was said, the reviews given, and its merge. */
export function activityEntries(activity: PullRequestActivity): ActivityEntry[] {
  const said: ActivityEntry[] = [
    ...activity.comments.map((comment) => ({ kind: "comment" as const, id: comment.id, who: comment.author, at: comment.createdAt, body: comment.body })),
    ...activity.reviews.map((review) => ({ kind: "review" as const, id: review.id, who: review.author, at: review.submittedAt, verdict: review.verdict, body: review.body })),
    ...(activity.merged ? [{ kind: "merged" as const, id: "merged", who: activity.merged.by, at: activity.merged.at }] : []),
  ];
  const commits = activity.commits.map((commit) => ({ kind: "commits" as const, id: commit.sha, who: commit.author, at: commit.committedAt, commits: [commit] }));
  const entries: ActivityEntry[] = [];
  for (const entry of [...commits, ...said].sort((a, b) => a.at - b.at)) {
    const last = entries.at(-1);
    if (entry.kind === "commits" && last?.kind === "commits" && last.who === entry.who) entries[entries.length - 1] = { ...last, at: entry.at, commits: [...last.commits, ...entry.commits] };
    else entries.push(entry);
  }
  return entries;
}

/** What a review's line says its author did. */
export const verdictWords: Record<PullRequestVerdict, string> = { approved: "approved", changes_requested: "requested changes", commented: "reviewed", dismissed: "had a review dismissed" };

/** A reviewer's standing beside their name; one still awaited has no verdict. */
export const reviewerWords: Record<PullRequestVerdict | "awaited", string> = {
  approved: "Approved",
  changes_requested: "Changes requested",
  commented: "Commented",
  dismissed: "Dismissed",
  awaited: "Awaited",
};

/**
 * The first line of what someone wrote that says something, without its Markdown marks: headings, emphasis, code
 * ticks and link targets. A line that only holds a reference, a comment or markup is passed over.
 */
export function excerpt(body: string): string {
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line || /^\[[^\]]*\]:/.test(line) || /^<[^>]+>$/.test(line) || /^(```|~~~|---|\|)/.test(line)) continue;
    const words = line
      .replace(/<[^>]+>/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^(#{1,6}|>|[-*+]|\d+\.)\s+/, "")
      .replace(/[*_`~]/g, "")
      .trim();
    if (words) return words;
  }
  return "";
}

/** The order a list of checks reads in: what failed, what still runs, what passed, then what never ran. */
const checkOrder: Record<PullRequestCheckState, number> = { failed: 0, running: 1, passed: 2, cancelled: 3, skipped: 4 };

export function orderedChecks(checks: readonly PullRequestCheck[]): PullRequestCheck[] {
  return [...checks].sort((a, b) => checkOrder[a.state] - checkOrder[b.state]);
}

export type ChecksTone = "bad" | "live" | "ok" | "muted";

/** How a pull request's checks stand in a few words, the worst news first. Null when it has none. */
export function checksSummary(checks: readonly PullRequestCheck[]): { tone: ChecksTone; words: string } | null {
  if (checks.length === 0) return null;
  const count = (state: PullRequestCheckState) => checks.filter((check) => check.state === state).length;
  const failed = count("failed");
  const running = count("running");
  const passed = count("passed");
  if (failed > 0) return { tone: "bad", words: `${failed} of ${checks.length} failed` };
  if (running > 0) return { tone: "live", words: `${running} of ${checks.length} running` };
  if (passed === 0) return { tone: "muted", words: "None ran" };
  const cancelled = count("cancelled");
  const skipped = count("skipped");
  return { tone: "ok", words: [`${passed} passed`, cancelled > 0 ? `${cancelled} cancelled` : null, skipped > 0 ? `${skipped} skipped` : null].filter(Boolean).join(", ") };
}

/** How long a check took: "42s", "3m 05s". */
export function checkDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}
