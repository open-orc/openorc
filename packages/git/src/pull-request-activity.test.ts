import { describe, expect, it } from "vitest";
import { pullRequestActivity, type RawActivity } from "./pull-request-activity.js";

const review = (login: string, state: string, submittedAt: string | null = "2026-01-02T00:00:00Z") => ({ id: `${login}-${state}`, author: { login }, body: "", state, submittedAt });

const raw: RawActivity = {
  author: { login: "ada" },
  commits: [{ oid: "abc", messageHeadline: "Add retries", committedDate: "2026-01-01T00:00:00Z", authors: [{ login: "ada" }] }],
  comments: [{ id: "c1", author: null, body: null, createdAt: "2026-01-01T12:00:00Z" }],
  reviews: [review("grace", "APPROVED"), review("linus", "PENDING", null)],
  latestReviews: [review("ada", "COMMENTED"), review("grace", "APPROVED"), review("alan", "CHANGES_REQUESTED")],
  reviewRequests: [{ login: "alan" }, { slug: "platform" }],
  statusCheckRollup: [{ __typename: "CheckRun", name: "Lint", status: "COMPLETED", conclusion: "SUCCESS" }],
  mergeable: "CONFLICTING",
  assignees: [{ login: "ada" }],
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

  it("leaves out a review still being written and names a deleted account ghost", () => {
    const activity = pullRequestActivity(raw);
    expect(activity.reviews.map((posted) => posted.author)).toEqual(["grace"]);
    expect(activity.comments).toEqual([{ id: "c1", author: "ghost", body: "", createdAt: Date.parse("2026-01-01T12:00:00Z") }]);
  });

  it("says whether it merges cleanly only when GitHub knows", () => {
    expect(pullRequestActivity(raw).mergeable).toBe(false);
    expect(pullRequestActivity({ ...raw, mergeable: "UNKNOWN" }).mergeable).toBeNull();
    expect(pullRequestActivity(raw).checks).toMatchObject([{ name: "Lint", state: "passed" }]);
  });
});
