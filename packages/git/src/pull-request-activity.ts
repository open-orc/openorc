import type { PullRequestActivity, PullRequestReviewerVerdict, PullRequestVerdict } from "@openorc/protocol";
import { pullRequestCheckList } from "./pull-request-status.js";

/** What `gh pr view --json` is asked for to tell a pull request's activity. */
export const ACTIVITY_FIELDS = "author,commits,comments,reviews,latestReviews,reviewRequests,statusCheckRollup,mergeable,assignees,milestone,mergedAt,mergedBy";

interface RawPerson {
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

export interface RawActivity {
  author: RawPerson | null;
  commits: { oid: string; messageHeadline: string; committedDate: string; authors: RawPerson[] | null }[] | null;
  comments: { id: string; author: RawPerson | null; body: string | null; createdAt: string }[] | null;
  reviews: RawReview[] | null;
  latestReviews: RawReview[] | null;
  reviewRequests: RawPerson[] | null;
  statusCheckRollup: unknown;
  mergeable: string | null;
  assignees: RawPerson[] | null;
  milestone: { title: string } | null;
  mergedAt: string | null;
  mergedBy: RawPerson | null;
}

const verdicts: Record<string, PullRequestVerdict> = { APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", COMMENTED: "commented", DISMISSED: "dismissed" };
const mergeable: Record<string, boolean> = { MERGEABLE: true, CONFLICTING: false };

/** A person by their login, a team by its slug. A deleted account reads as GitHub's "ghost". */
const who = (person: RawPerson | null | undefined): string => person?.login || person?.slug || person?.name || "ghost";

/**
 * Everyone but the author who reviewed or was asked to. Someone asked again after reviewing is awaited again, as on
 * GitHub, and those awaited come last.
 */
function reviewers(raw: RawActivity): PullRequestReviewerVerdict[] {
  const author = who(raw.author);
  const asked = (raw.reviewRequests ?? []).map(who);
  const reviewed = (raw.latestReviews ?? [])
    .map((review) => ({ login: who(review.author), verdict: verdicts[review.state] ?? null }))
    .filter((review) => review.verdict !== null && review.login !== author && !asked.includes(review.login));
  return [...reviewed, ...asked.map((login) => ({ login, verdict: null }))];
}

/**
 * Everyone a pull request's page shows a face for, each with their picture: gh's own view of a pull request names
 * people and leaves their pictures out. A team is asked to review by its slug.
 */
export const FACES_QUERY = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      author { ...face }
      assignees(first: 50) { nodes { ...face } }
      participants(first: 100) { nodes { ...face } }
      reviewRequests(first: 50) { nodes { requestedReviewer { ...face ... on Team { slug avatarUrl(size: 64) } } } }
      comments(first: 100) { nodes { author { ...face } } }
      reviews(first: 100) { nodes { author { ...face } } }
    }
  }
}
fragment face on Actor { login avatarUrl(size: 64) }`;

/** Each picture in the faces query's answer, by its owner's login or its team's slug, wherever in the answer it stands. */
export function pullRequestFaces(answer: unknown, faces: Record<string, string> = {}): Record<string, string> {
  if (!answer || typeof answer !== "object") return faces;
  const { login, slug, avatarUrl } = answer as { login?: unknown; slug?: unknown; avatarUrl?: unknown };
  const name = typeof login === "string" ? login : slug;
  if (typeof name === "string" && typeof avatarUrl === "string") faces[name] = avatarUrl;
  for (const within of Object.values(answer)) pullRequestFaces(within, faces);
  return faces;
}

/** A pull request's activity as gh's JSON describes it, in the app's own terms. A review still being written on GitHub is left out. */
export function pullRequestActivity(raw: RawActivity, faces: Record<string, string>): PullRequestActivity {
  return {
    commits: (raw.commits ?? []).map((commit) => ({
      sha: commit.oid,
      headline: commit.messageHeadline,
      author: who(commit.authors?.[0]),
      committedAt: Date.parse(commit.committedDate),
    })),
    comments: (raw.comments ?? []).map((comment) => ({ id: comment.id, author: who(comment.author), body: comment.body ?? "", createdAt: Date.parse(comment.createdAt) })),
    reviews: (raw.reviews ?? []).flatMap((review) => {
      const verdict = verdicts[review.state];
      return verdict && review.submittedAt ? [{ id: review.id, author: who(review.author), verdict, body: review.body ?? "", submittedAt: Date.parse(review.submittedAt) }] : [];
    }),
    reviewers: reviewers(raw),
    checks: pullRequestCheckList(raw.statusCheckRollup),
    mergeable: mergeable[raw.mergeable ?? ""] ?? null,
    assignees: (raw.assignees ?? []).map(who),
    milestone: raw.milestone?.title ?? null,
    faces,
    merged: raw.mergedAt ? { at: Date.parse(raw.mergedAt), by: raw.mergedBy ? who(raw.mergedBy) : null } : null,
  };
}
