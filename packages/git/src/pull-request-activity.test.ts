import { describe, expect, it } from "vitest";
import { pullRequestActivity, pullRequestFaces, type RawActivity } from "./pull-request-activity.js";

const review = (login: string, state: string, submittedAt: string | null = "2026-01-02T00:00:00Z") => ({ id: `${login}-${state}`, author: { login }, body: "", state, submittedAt });
const whole = { hasNextPage: false, endCursor: null };

const raw: RawActivity = {
  author: { __typename: "User", login: "ada" },
  commits: {
    nodes: [{ commit: { oid: "abc", messageHeadline: "Add retries", committedDate: "2026-01-01T00:00:00Z", authors: { nodes: [{ name: "Ada L.", user: { login: "ada" } }] } } }],
    pageInfo: whole,
  },
  comments: { nodes: [{ id: "c1", author: null, body: null, createdAt: "2026-01-01T12:00:00Z" }], pageInfo: whole },
  reviews: { nodes: [review("grace", "APPROVED"), review("linus", "PENDING", null)], pageInfo: whole },
  latestReviews: { nodes: [review("ada", "COMMENTED"), review("grace", "APPROVED"), review("alan", "CHANGES_REQUESTED")] },
  reviewRequests: { nodes: [{ requestedReviewer: { login: "alan" } }, { requestedReviewer: { slug: "platform" } }] },
  statusCheckRollup: {
    contexts: { nodes: [{ __typename: "CheckRun", name: "Lint", status: "COMPLETED", conclusion: "SUCCESS", checkSuite: { workflowRun: { workflow: { name: "CI" } } } }], pageInfo: whole },
  },
  mergeable: "CONFLICTING",
  assignees: { nodes: [{ login: "ada" }] },
  milestone: { title: "Beta" },
  mergedAt: null,
  mergedBy: null,
};

describe("pullRequestActivity", () => {
  it("lists who reviewed, without the author, and awaits anyone asked again", () => {
    expect(pullRequestActivity(raw).reviewers).toEqual([
      { login: "grace", verdict: "approved" },
      { login: "alan", verdict: null },
      { login: "platform", verdict: null },
    ]);
  });

  it("leaves out a request that names no reviewer, as a team this account can't see is asked", () => {
    const reviewRequests = { nodes: [{ requestedReviewer: null }, { requestedReviewer: { login: "alan" } }, { requestedReviewer: null }] };
    expect(pullRequestActivity({ ...raw, reviewRequests }).reviewers).toEqual([
      { login: "grace", verdict: "approved" },
      { login: "alan", verdict: null },
    ]);
  });

  it("leaves out a review still being written and names a deleted account ghost", () => {
    const activity = pullRequestActivity(raw);
    expect(activity.reviews.map((posted) => posted.author)).toEqual(["grace"]);
    expect(activity.comments).toEqual([{ id: "c1", author: "ghost", body: "", createdAt: Date.parse("2026-01-01T12:00:00Z") }]);
  });

  it("finds each person's picture, and a team's by its slug, wherever the answer holds it", () => {
    const answer = {
      data: {
        repository: {
          pullRequest: {
            author: { login: "ada", avatarUrl: "https://avatars.githubusercontent.com/u/1?s=64" },
            reviewRequests: { nodes: [{ requestedReviewer: { slug: "platform", avatarUrl: "https://avatars.githubusercontent.com/t/2?s=64" } }, { requestedReviewer: null }] },
            comments: { nodes: [{ author: null }, { author: { login: "vercel", avatarUrl: "https://avatars.githubusercontent.com/in/3?s=64" } }] },
          },
        },
      },
    };
    expect(pullRequestFaces(answer)).toEqual({
      ada: "https://avatars.githubusercontent.com/u/1?s=64",
      platform: "https://avatars.githubusercontent.com/t/2?s=64",
      vercel: "https://avatars.githubusercontent.com/in/3?s=64",
    });
  });

  it("carries the picture of everyone it names, an app that wrote the pull request under the name its page gives it", () => {
    const bot = { __typename: "Bot", login: "dependabot", avatarUrl: "https://avatars.githubusercontent.com/in/29110?s=64" };
    const grace = { login: "grace", avatarUrl: "https://avatars.githubusercontent.com/u/2?s=64" };
    const activity = pullRequestActivity({ ...raw, author: bot, assignees: { nodes: [grace] } });
    expect(activity.faces).toEqual({ dependabot: bot.avatarUrl, "app/dependabot": bot.avatarUrl, grace: grace.avatarUrl });
  });

  it("names a commit's author by their account, or as the commit does when no account wrote it", () => {
    const by = (author: { name: string | null; user: { login: string } | null }) =>
      pullRequestActivity({ ...raw, commits: { nodes: [{ commit: { ...raw.commits.nodes[0]!.commit, authors: { nodes: [author] } } }], pageInfo: whole } }).commits[0]!.author;
    expect(by({ name: "Ada L.", user: { login: "ada" } })).toBe("ada");
    expect(by({ name: "Build Machine", user: null })).toBe("Build Machine");
  });

  it("says whether it merges cleanly only when GitHub knows", () => {
    expect(pullRequestActivity(raw).mergeable).toBe(false);
    expect(pullRequestActivity({ ...raw, mergeable: "UNKNOWN" }).mergeable).toBeNull();
    expect(pullRequestActivity(raw).checks).toMatchObject([{ name: "Lint", workflow: "CI", state: "passed" }]);
  });
});
