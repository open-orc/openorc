import { describe, expect, it } from "vitest";
import type { PullRequestActivity, PullRequestCheck, PullRequestCheckState } from "@openorc/protocol";
import { activityEntries, checkDuration, checksSummary, excerpt, orderedChecks } from "./pull-request-activity";

const commit = (sha: string, author: string, committedAt: number) => ({ sha, headline: sha, author, committedAt });
const check = (name: string, state: PullRequestCheckState): PullRequestCheck => ({ name, workflow: null, state, url: null, durationMs: null });
const empty: PullRequestActivity = { commits: [], comments: [], reviews: [], reviewers: [], checks: [], mergeable: null, assignees: [], milestone: null, faces: {}, merged: null };

describe("activityEntries", () => {
  it("tells what happened oldest first, with one line for a run of one author's commits", () => {
    const entries = activityEntries({
      ...empty,
      commits: [commit("a", "ada", 1), commit("b", "ada", 2), commit("c", "ada", 5), commit("d", "grace", 6)],
      comments: [{ id: "c1", author: "grace", body: "Looks close", createdAt: 3 }],
      reviews: [{ id: "r1", author: "grace", verdict: "approved", body: "", submittedAt: 7 }],
      merged: { at: 8, by: "ada" },
    });
    expect(entries.map((entry) => (entry.kind === "commits" ? `${entry.who}:${entry.commits.map((c) => c.sha).join("")}@${entry.at}` : entry.kind))).toEqual([
      "ada:ab@2",
      "comment",
      "ada:c@5",
      "grace:d@6",
      "review",
      "merged",
    ]);
  });
});

describe("excerpt", () => {
  it("gives the first line that says something, without its Markdown", () => {
    expect(excerpt("<!-- bot -->\n\n## **Verification** details\nMore")).toBe("Verification details");
    expect(excerpt("[vercel]: https://vercel.com\n- See the [preview](https://example.com) in `staging`")).toBe("See the preview in staging");
    expect(excerpt("\n```\n")).toBe("");
  });
});

describe("checksSummary", () => {
  it("leads with the worst news", () => {
    expect(checksSummary([])).toBeNull();
    expect(checksSummary([check("a", "failed"), check("b", "running"), check("c", "passed")])).toEqual({ tone: "bad", words: "1 of 3 failed" });
    expect(checksSummary([check("a", "running"), check("b", "passed")])).toEqual({ tone: "live", words: "1 of 2 running" });
    expect(checksSummary([check("a", "passed"), check("b", "skipped")])).toEqual({ tone: "ok", words: "1 passed, 1 skipped" });
    expect(checksSummary([check("a", "passed"), check("b", "cancelled"), check("c", "skipped")])).toEqual({ tone: "ok", words: "1 passed, 1 cancelled, 1 skipped" });
    expect(checksSummary([check("a", "skipped")])).toEqual({ tone: "muted", words: "None ran" });
  });

  it("orders failed checks first and times them in minutes and seconds", () => {
    expect(orderedChecks([check("a", "skipped"), check("b", "passed"), check("c", "failed"), check("d", "running")]).map((c) => c.name)).toEqual(["c", "d", "b", "a"]);
    expect([checkDuration(42_000), checkDuration(185_000)]).toEqual(["42s", "3m 05s"]);
  });
});
