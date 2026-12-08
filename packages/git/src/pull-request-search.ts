import type { PullRequestNarrowing, PullRequestReviewFilter, PullRequestSort, PullRequestStateFilter } from "@openorc/protocol";

/** Each state as search terms: drafts are open, and closed means closed without merging. */
const stateTerms: Record<PullRequestStateFilter, string[]> = {
  open: ["is:open"],
  draft: ["is:open", "draft:true"],
  merged: ["is:merged"],
  closed: ["is:closed", "is:unmerged"],
  any: [],
};

export const STATES = Object.keys(stateTerms) as PullRequestStateFilter[];

const reviewTerms: Record<PullRequestReviewFilter, string> = {
  none: "review:none",
  required: "review:required",
  approved: "review:approved",
  changes_requested: "review:changes_requested",
  reviewed_by_you: "reviewed-by:@me",
  not_reviewed_by_you: "-reviewed-by:@me",
  awaiting_you: "user-review-requested:@me",
  awaiting_you_or_team: "review-requested:@me",
};

const sortTerms: Record<PullRequestSort, string> = {
  newest: "sort:created-desc",
  oldest: "sort:created-asc",
  most_commented: "sort:comments-desc",
  least_commented: "sort:comments-asc",
  recently_updated: "sort:updated-desc",
  least_recently_updated: "sort:updated-asc",
  best_match: "sort:relevance-desc",
  reactions_thumbs_up: "sort:reactions-+1-desc",
  reactions_thumbs_down: "sort:reactions--1-desc",
  reactions_laugh: "sort:reactions-smile-desc",
  reactions_hooray: "sort:reactions-tada-desc",
  reactions_confused: "sort:reactions-thinking_face-desc",
  reactions_heart: "sort:reactions-heart-desc",
  reactions_rocket: "sort:reactions-rocket-desc",
  reactions_eyes: "sort:reactions-eyes-desc",
};

/** Whether a list asks for more than its tab: any filter, or an order other than newest first. */
export function isNarrowed(narrowing: PullRequestNarrowing): boolean {
  return Object.entries(narrowing).some(([key, value]) => value !== undefined && !(key === "sort" && value === "newest"));
}

/** Each author once, compared as GitHub compares logins: without regard to case. */
function distinctAuthors(authors: readonly string[]): string[] {
  const seen = new Set<string>();
  return authors.filter((author) => {
    const key = author.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * A filtered list of one repository (`owner/name`) as one GitHub search, the way GitHub's filter bar writes it: the
 * authors as alternatives, every label, one of each other filter, what must be missing, then the order. Names are
 * quoted; the schema keeps quotes out of them.
 */
export function searchQuery(repository: string, state: PullRequestStateFilter, narrowing: PullRequestNarrowing): string {
  const authors = distinctAuthors(narrowing.authors ?? []);
  const terms = [
    `repo:${repository}`,
    "is:pr",
    ...stateTerms[state],
    authors.length > 0 ? `(${authors.map((author) => `author:${author}`).join(" OR ")})` : null,
    ...(narrowing.labels ?? []).map((name) => `label:"${name}"`),
    narrowing.assignee ? `assignee:${narrowing.assignee}` : null,
    narrowing.milestone ? `milestone:"${narrowing.milestone}"` : null,
    narrowing.project ? `project:${narrowing.project}` : null,
    narrowing.review ? reviewTerms[narrowing.review] : null,
    ...(narrowing.missing ?? []).map((missing) => `no:${missing}`),
    sortTerms[narrowing.sort ?? "newest"],
  ];
  return terms.filter(Boolean).join(" ");
}
