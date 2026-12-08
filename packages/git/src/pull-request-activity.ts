import type { PullRequestActivity, PullRequestReviewerVerdict, PullRequestVerdict } from "@openorc/protocol";
import { pullRequestCheckList } from "./pull-request-status.js";

/** A list GitHub gives a page at a time. */
export interface Paged<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

/** A pull request's lists that can run past one page, by the query variable that carries each one's cursor. */
export type PagedLists<T> = Record<string, (pull: T) => Paged<unknown> | null | undefined>;

const PAGE = "pageInfo { hasNextPage endCursor }";

/**
 * A pull request's commits, checks, reviewers, posted reviews and comments, with the picture of everyone it names:
 * gh's own view of a pull request leaves pictures out. A team is asked to review by its slug.
 */
export const ACTIVITY_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $commits: String, $comments: String, $reviews: String, $checks: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      author { __typename ...face }
      mergeable
      mergedAt
      mergedBy { ...face }
      milestone { title }
      assignees(first: 50) { nodes { ...face } }
      commits(first: 100, after: $commits) { nodes { commit { oid messageHeadline committedDate authors(first: 1) { nodes { name user { ...face } } } } } ${PAGE} }
      comments(first: 100, after: $comments) { nodes { id author { ...face } body createdAt } ${PAGE} }
      reviews(first: 100, after: $reviews) { nodes { id author { ...face } body state submittedAt } ${PAGE} }
      latestReviews(first: 100) { nodes { author { ...face } state } }
      reviewRequests(first: 50) { nodes { requestedReviewer { ...face ... on Team { slug avatarUrl(size: 64) } } } }
      statusCheckRollup {
        contexts(first: 100, after: $checks) {
          nodes {
            __typename
            ... on CheckRun { name status conclusion detailsUrl startedAt completedAt checkSuite { workflowRun { workflow { name } } } }
            ... on StatusContext { context state targetUrl }
          }
          ${PAGE}
        }
      }
    }
  }
}
fragment face on Actor { login avatarUrl(size: 64) }`;

export interface RawPerson {
  __typename?: string;
  login?: string | null;
  name?: string | null;
  slug?: string | null;
}

interface RawReview {
  id: string;
  author: RawPerson | null;
  body: string | null;
  state: string;
  submittedAt: string | null;
}

/** A check as GitHub lists it: a run names its workflow through the suite it belongs to. */
type RawCheck = Record<string, unknown> & { checkSuite?: { workflowRun: { workflow: { name: string } } | null } | null };

export interface RawActivity {
  author: RawPerson | null;
  commits: Paged<{ commit: { oid: string; messageHeadline: string; committedDate: string; authors: { nodes: { name: string | null; user: RawPerson | null }[] } } }>;
  comments: Paged<{ id: string; author: RawPerson | null; body: string | null; createdAt: string }>;
  reviews: Paged<RawReview>;
  latestReviews: { nodes: Pick<RawReview, "author" | "state">[] } | null;
  reviewRequests: { nodes: { requestedReviewer: RawPerson | null }[] } | null;
  statusCheckRollup: { contexts: Paged<RawCheck> } | null;
  mergeable: string | null;
  assignees: { nodes: RawPerson[] };
  milestone: { title: string } | null;
  mergedAt: string | null;
  mergedBy: RawPerson | null;
}

/** The lists of the activity query that are read to their ends. */
export const ACTIVITY_LISTS: PagedLists<RawActivity> = {
  commits: (pull) => pull.commits,
  comments: (pull) => pull.comments,
  reviews: (pull) => pull.reviews,
  checks: (pull) => pull.statusCheckRollup?.contexts,
};

const verdicts: Record<string, PullRequestVerdict> = { APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", COMMENTED: "commented", DISMISSED: "dismissed" };
export const mergeable: Record<string, boolean> = { MERGEABLE: true, CONFLICTING: false };

/** A person by their login, a team by its slug. A deleted account reads as GitHub's "ghost". */
export const who = (person: RawPerson | null | undefined): string => person?.login || person?.slug || person?.name || "ghost";

/**
 * Everyone but the author who reviewed or was asked to. Someone asked again after reviewing is awaited again, as on
 * GitHub, and those awaited come last. A team this account can't see is asked with no reviewer named, and is left out.
 */
function reviewers(raw: RawActivity): PullRequestReviewerVerdict[] {
  const author = who(raw.author);
  const asked = (raw.reviewRequests?.nodes ?? []).flatMap((request) => (request.requestedReviewer ? [who(request.requestedReviewer)] : []));
  const reviewed = (raw.latestReviews?.nodes ?? [])
    .map((review) => ({ login: who(review.author), verdict: verdicts[review.state] ?? null }))
    .filter((review) => review.verdict !== null && review.login !== author && !asked.includes(review.login));
  return [...reviewed, ...asked.map((login) => ({ login, verdict: null }))];
}

/** Each picture in an answer, by its owner's login or its team's slug, wherever in the answer it stands. */
export function pullRequestFaces(answer: unknown, faces: Record<string, string> = {}): Record<string, string> {
  if (!answer || typeof answer !== "object") return faces;
  const { login, slug, avatarUrl } = answer as { login?: unknown; slug?: unknown; avatarUrl?: unknown };
  const name = typeof login === "string" ? login : slug;
  if (typeof name === "string" && typeof avatarUrl === "string") faces[name] = avatarUrl;
  for (const within of Object.values(answer)) pullRequestFaces(within, faces);
  return faces;
}

/** The pictures of everyone the activity names. The pull request itself names an app that wrote it `app/<login>`. */
function activityFaces(raw: RawActivity): Record<string, string> {
  const faces = pullRequestFaces(raw);
  const author = raw.author?.login;
  if (author && raw.author?.__typename !== "User" && faces[author]) faces[`app/${author}`] = faces[author];
  return faces;
}

/** A pull request's activity as GitHub describes it, in the app's own terms. A review still being written on GitHub is left out. */
export function pullRequestActivity(raw: RawActivity): PullRequestActivity {
  return {
    commits: raw.commits.nodes.map(({ commit }) => {
      const author = commit.authors.nodes[0];
      return { sha: commit.oid, headline: commit.messageHeadline, author: who(author?.user ?? author), committedAt: Date.parse(commit.committedDate) };
    }),
    comments: raw.comments.nodes.map((comment) => ({ id: comment.id, author: who(comment.author), body: comment.body ?? "", createdAt: Date.parse(comment.createdAt) })),
    reviews: raw.reviews.nodes.flatMap((review) => {
      const verdict = verdicts[review.state];
      return verdict && review.submittedAt ? [{ id: review.id, author: who(review.author), verdict, body: review.body ?? "", submittedAt: Date.parse(review.submittedAt) }] : [];
    }),
    reviewers: reviewers(raw),
    checks: pullRequestCheckList((raw.statusCheckRollup?.contexts.nodes ?? []).map((check) => ({ ...check, workflowName: check.checkSuite?.workflowRun?.workflow.name }))),
    mergeable: mergeable[raw.mergeable ?? ""] ?? null,
    assignees: raw.assignees.nodes.map(who),
    milestone: raw.milestone?.title ?? null,
    faces: activityFaces(raw),
    merged: raw.mergedAt ? { at: Date.parse(raw.mergedAt), by: raw.mergedBy ? who(raw.mergedBy) : null } : null,
  };
}
