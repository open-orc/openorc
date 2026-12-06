import { describe, expect, it } from "vitest";
import { pullRequestThreads, type RawThreads } from "./pull-request-threads.js";

const said = (id: string, login: string | null, state = "SUBMITTED") => ({
  id,
  author: login ? { login, avatarUrl: `https://avatars.githubusercontent.com/${login}?s=64` } : null,
  body: `From ${login}`,
  createdAt: "2026-01-02T00:00:00Z",
  url: `https://github.com/acme/app/pull/7#discussion_${id}`,
  state,
});

const thread = (over: Partial<RawThreads["reviewThreads"]["nodes"][number]> = {}): RawThreads["reviewThreads"]["nodes"][number] => ({
  id: "t1",
  path: "src/retry.ts",
  line: 12,
  startLine: null,
  originalLine: 12,
  diffSide: "RIGHT",
  startDiffSide: null,
  isResolved: false,
  isOutdated: false,
  comments: { nodes: [said("c1", "grace"), said("c2", "ada")] },
  ...over,
});

const read = (...nodes: RawThreads["reviewThreads"]["nodes"]) => pullRequestThreads({ reviewThreads: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } });

describe("pullRequestThreads", () => {
  it("reads a conversation with its line, everything said in it and everyone's picture", () => {
    const { threads, faces } = read(thread());
    expect(threads).toEqual([expect.objectContaining({ id: "t1", path: "src/retry.ts", line: 12, side: "new", startLine: null, startSide: null, outdated: false, resolved: false })]);
    expect(threads[0]!.comments.map((comment) => [comment.author, comment.body, comment.url])).toEqual([
      ["grace", "From grace", "https://github.com/acme/app/pull/7#discussion_c1"],
      ["ada", "From ada", "https://github.com/acme/app/pull/7#discussion_c2"],
    ]);
    expect(faces).toEqual({ grace: "https://avatars.githubusercontent.com/grace?s=64", ada: "https://avatars.githubusercontent.com/ada?s=64" });
  });

  it("reads a range on the removed side, and an outdated or resolved conversation as GitHub marks it", () => {
    const { threads } = read(thread({ line: 9, startLine: 7, diffSide: "LEFT", startDiffSide: "LEFT" }), thread({ id: "t2", line: null, originalLine: 30, isOutdated: true, isResolved: true }));
    expect(threads[0]).toMatchObject({ line: 9, side: "old", startLine: 7, startSide: "old" });
    expect(threads[1]).toMatchObject({ line: null, originalLine: 30, outdated: true, resolved: true });
  });

  it("reads a range GitHub gives back ending where it starts, or before, as its last line", () => {
    const { threads } = read(thread({ line: 62, startLine: 62, startDiffSide: "RIGHT" }), thread({ id: "t2", line: 74, startLine: 76, startDiffSide: "RIGHT" }));
    expect(threads.map((conversation) => [conversation.line, conversation.startLine, conversation.startSide])).toEqual([
      [62, null, null],
      [74, null, null],
    ]);
  });

  it("leaves out what is still being written on GitHub, and a conversation with nothing else in it", () => {
    const { threads } = read(thread({ comments: { nodes: [said("c1", null), said("c2", "ada", "PENDING")] } }), thread({ id: "t2", comments: { nodes: [said("c3", "ada", "PENDING")] } }));
    expect(threads).toHaveLength(1);
    expect(threads[0]!.comments.map((comment) => comment.author)).toEqual(["ghost"]);
  });
});
