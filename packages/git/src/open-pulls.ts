import type { OpenPull } from "@openorc/protocol";
import { mergeable } from "./pull-request-activity.js";
import { DECISIONS, pullRequestCheckList } from "./pull-request-status.js";

/** The open pull requests read of each repository: the latest changed, enough for a glance at where things stand. */
const OPEN_LIMIT = 20;

const OPEN_PULLS = `pullRequests(states: OPEN, first: ${OPEN_LIMIT}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      nodes {
        number title url isDraft updatedAt reviewDecision mergeable author { login }
        reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
          __typename
          ... on CheckRun { status conclusion }
          ... on StatusContext { state }
        } } } } } }
      }
    }`;

/**
 * One request for `count` repositories' open pull requests, the latest changed first, each with how its checks stand
 * and whether it can merge, and for the account gh is signed in as. Repository `i` is the answer's `r<i>`, named by
 * the variables `o<i>` and `n<i>`.
 */
export function openPullsQuery(count: number): string {
  const each = Array.from({ length: count }, (_, index) => index);
  return `query(${each.map((index) => `$o${index}: String!, $n${index}: String!`).join(", ")}) {
  viewer { login }
  ${each.map((index) => `r${index}: repository(owner: $o${index}, name: $n${index}) {\n    ${OPEN_PULLS}\n  }`).join("\n  ")}
}`;
}

/** The variables `openPullsQuery` takes for these repositories, each an `owner/name`. */
export function openPullsVariables(repositories: string[]): Record<string, string> {
  return Object.fromEntries(
    repositories.flatMap((repository, index) => {
      const [owner = "", name = ""] = repository.split("/");
      return [
        [`o${index}`, owner],
        [`n${index}`, name],
      ];
    }),
  );
}

interface RawOpenPull {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  updatedAt: string;
  reviewDecision: string | null;
  mergeable: string | null;
  author: { login: string } | null;
  reviewRequests: { nodes: { requestedReviewer: { login?: string } | null }[] } | null;
  commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: Record<string, unknown>[] } } | null } }[] };
}

/** What `openPullsQuery` answers with. A repository GitHub won't show this account is null. */
export type RawOpenPulls = { viewer?: { login: string } | null } & Record<string, { pullRequests: { totalCount: number; nodes: RawOpenPull[] } } | null | undefined>;

/** A repository's open pull requests at a glance: how many there are, and the latest changed among them. */
export interface RepositoryOpenPulls {
  total: number;
  pulls: OpenPull[];
}

function openPull(raw: RawOpenPull, viewer: string | undefined): OpenPull {
  const asked = (raw.reviewRequests?.nodes ?? []).map((request) => request.requestedReviewer?.login);
  return {
    number: raw.number,
    title: raw.title,
    url: raw.url,
    isDraft: raw.isDraft,
    updatedAt: Date.parse(raw.updatedAt),
    reviewDecision: DECISIONS[raw.reviewDecision ?? ""] ?? null,
    yours: viewer !== undefined && raw.author?.login === viewer,
    askedOfYou: viewer !== undefined && asked.includes(viewer),
    checks: pullRequestCheckList(raw.commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes).map((check) => check.state),
    mergeable: mergeable[raw.mergeable ?? ""] ?? null,
  };
}

/** Each of `count` repositories' open pull requests, in the order `openPullsQuery` asked; null for one the answer leaves out. */
export function repositoryOpenPulls(raw: RawOpenPulls | null | undefined, count: number): (RepositoryOpenPulls | null)[] {
  const viewer = raw?.viewer?.login;
  return Array.from({ length: count }, (_, index) => {
    const pulls = raw?.[`r${index}`]?.pullRequests;
    return pulls ? { total: pulls.totalCount, pulls: pulls.nodes.map((pull) => openPull(pull, viewer)) } : null;
  });
}
