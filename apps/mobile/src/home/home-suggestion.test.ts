import type { ThreadSummary } from "@openorc/protocol";
import { expect, it } from "vitest";
import { homeSuggestion } from "./home-suggestion";
import { fixtureThreads } from "./test-fixtures/threads";

const row = (id: string, fields: Partial<ThreadSummary> = {}): ThreadSummary => ({
  ...fixtureThreads[0]!,
  id,
  archivedAt: null,
  snoozedUntil: null,
  activity: "waiting",
  liveRunId: id + "-run",
  ...fields,
});

it("picks the newest ask for the reader and counts the other actionable chats", () => {
  const first = row("first", { lastActivityAt: 20 });
  const second = row("second", { lastActivityAt: 12 });
  const other = row("shared", { lastActivityAt: 30, owner: { brain: "hosted", reach: "live", heardAt: 1, startedBy: { name: "Teammate", image: null } } });
  const inbox = [{ kind: "thread" as const, thread: first, reason: "approval" as const, detail: "Build the project", runId: "first-run" }];
  expect(homeSuggestion([other, second, first], [], inbox, 35)).toMatchObject({ thread: { id: "first" }, label: "Needs your approval", detail: "Build the project", waiting: 2 });
  expect(homeSuggestion([first], [], [{ ...inbox[0]!, runId: "previous" }], 35)?.detail).toBeUndefined();
});

it("uses recent work when there is no ask, leaving Home quiet when nothing is eligible", () => {
  const recent = row("recent", { activity: "idle" });
  const dismissed = [row("resolved", { archivedAt: 3 }), row("later", { snoozedUntil: 100 }), row("agent", { parentRelation: "subagent" })];
  expect(homeSuggestion(dismissed, [...dismissed, row("waiting-for-teammate"), recent], [], 50)).toMatchObject({ thread: recent, label: "Continue thread", waiting: 0 });
  expect(homeSuggestion(dismissed, [], [], 50)).toBeNull();
});
