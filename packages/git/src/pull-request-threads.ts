import type { PullRequestSide, PullRequestThread, PullRequestThreads } from "@openorc/protocol";
import { pullRequestFaces, who, type Paged, type PagedLists, type RawPerson } from "./pull-request-activity.js";

/** The conversations on a pull request's changes, each with the first hundred things said in it. */
export const THREADS_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $threads: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $threads) {
        nodes {
          id path line startLine originalLine diffSide startDiffSide isResolved isOutdated
          comments(first: 100) { nodes { id author { login avatarUrl(size: 64) } body createdAt url state } }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;

interface RawThread {
  id: string;
  path: string;
  line: number | null;
  startLine: number | null;
  originalLine: number | null;
  diffSide: string;
  startDiffSide: string | null;
  isResolved: boolean;
  isOutdated: boolean;
  comments: { nodes: { id: string; author: RawPerson | null; body: string; createdAt: string; url: string; state: string }[] };
}

export interface RawThreads {
  reviewThreads: Paged<RawThread>;
}

/** The list of the threads query that is read to its end. */
export const THREAD_LISTS: PagedLists<RawThreads> = { threads: (pull) => pull.reviewThreads };

const side = (github: string): PullRequestSide => (github === "LEFT" ? "old" : "new");

/** One conversation in the app's own terms. What its reader has written on GitHub and not yet posted is left out. */
function thread(raw: RawThread): PullRequestThread {
  return {
    id: raw.id,
    path: raw.path,
    line: raw.line,
    side: side(raw.diffSide),
    startLine: raw.startLine,
    startSide: raw.startLine !== null && raw.startDiffSide ? side(raw.startDiffSide) : null,
    originalLine: raw.originalLine,
    outdated: raw.isOutdated,
    resolved: raw.isResolved,
    comments: raw.comments.nodes
      .filter((comment) => comment.state !== "PENDING")
      .map((comment) => ({ id: comment.id, author: who(comment.author), body: comment.body, createdAt: Date.parse(comment.createdAt), url: comment.url })),
  };
}

/** A pull request's conversations as GitHub describes them, in the order they began, with the picture of everyone in them. */
export function pullRequestThreads(raw: RawThreads): PullRequestThreads {
  return {
    threads: raw.reviewThreads.nodes.map(thread).filter((conversation) => conversation.comments.length > 0),
    faces: pullRequestFaces(raw),
  };
}
