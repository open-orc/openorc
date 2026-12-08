import { expect, test } from "vitest";
import type { WorkEvidence } from "@openorc/protocol";
import {
  briefClauses,
  clauseJoin,
  elapsedWords,
  hourBoundaries,
  memoryWords,
  meterDots,
  oncePerRepository,
  proofPills,
  pullReviewWord,
  pullStanding,
  pullWantsYou,
  serversByLoad,
  suggestionsInTurn,
  weekActivity,
  WEEK_HOURS,
  wholeCommand,
  withBrief,
} from "./dashboard";

const sentence = (counts: Parameters<typeof briefClauses>[0]) => {
  const clauses = briefClauses(counts);
  return clauses.map((clause, index) => `${clauseJoin(index, clauses.length)}${clause.strong} ${clause.rest}`).join("");
};

test("the sentence names each thing once and drops the noun after its own kind", () => {
  expect(sentence({ working: 3, waiting: 2, ready: 1, review: 0 })).toBe("three threads are working, two are waiting on you, and one pull request is ready to merge");
  expect(sentence({ working: 0, waiting: 1, ready: 0, review: 2 })).toBe("one thread is waiting on you and two pull requests want your review");
  expect(sentence({ working: 1, waiting: 0, ready: 2, review: 1 })).toBe("one thread is working, two pull requests are ready to merge, and one wants your review");
  expect(sentence({ working: 14, waiting: 0, ready: 0, review: 0 })).toBe("14 threads are working");
  expect(briefClauses({ working: 0, waiting: 0, ready: 0, review: 0 })).toEqual([]);
});

test("the week is an hour a column, ending with the hour now", () => {
  const now = Date.UTC(2026, 11, 8, 14, 20);
  const boundaries = hourBoundaries(now);
  expect(boundaries).toHaveLength(WEEK_HOURS + 1);
  expect(boundaries.at(-1)).toBe(Date.UTC(2026, 11, 8, 15));
  expect(boundaries[0]).toBe(Date.UTC(2026, 11, 1, 15));
});

test("a week's hours light by how busy they were, and add up to its turns and steps", () => {
  const day = (turns: number, steps: number) => ({ turns, steps, threads: 1, agents: [] });
  const quiet = Array.from({ length: WEEK_HOURS }, () => day(0, 0));
  const week = weekActivity({ days: [day(3, 4), day(0, 30), ...quiet.slice(2)] }, 7);
  expect(week.turns).toBe(3);
  expect(week.steps).toBe(34);
  expect(week.levels.slice(0, 3)).toEqual([1, 7, 0]);
  expect(weekActivity(undefined, 7)).toEqual({ levels: quiet.map(() => 0), turns: 0, steps: 0 });
});

test("a pull request stands where its checks leave it", () => {
  const pull = { isDraft: false, reviewDecision: null, mergeable: true as boolean | null };
  expect(pullStanding({ ...pull, checks: [] })).toMatchObject({ dots: [], word: null, ready: false });
  expect(pullStanding({ ...pull, checks: ["passed", "skipped", "passed"] })).toEqual({ dots: ["ok", "ok"], word: "Ready to merge", tone: "ok", ready: true });
  expect(pullStanding({ ...pull, checks: ["running", "passed", "failed"] })).toEqual({ dots: ["ok", "bad", "run"], word: "1 failing", tone: "bad", ready: false });
  expect(pullStanding({ ...pull, mergeable: null, checks: ["running", "passed"] })).toMatchObject({ word: "1 of 2 checks", tone: null, ready: false });
  expect(pullStanding({ ...pull, mergeable: false, checks: ["passed"] })).toMatchObject({ word: "Conflicts", tone: "bad", ready: false });
  expect(pullStanding({ ...pull, isDraft: true, checks: ["passed"] })).toMatchObject({ word: null, ready: false });
  expect(pullStanding({ ...pull, reviewDecision: "review_required", checks: ["passed"] })).toMatchObject({ word: null, ready: false });
});

test("a pull request's reviews say whose move it is", () => {
  const pull = { askedOfYou: false, yours: false, isDraft: false, reviewDecision: null };
  expect(pullWantsYou({ ...pull, askedOfYou: true })).toBe(true);
  expect(pullWantsYou({ ...pull, yours: true, reviewDecision: "changes_requested" })).toBe(true);
  expect(pullWantsYou({ ...pull, reviewDecision: "changes_requested" })).toBe(false);
  expect([pull, { ...pull, askedOfYou: true }, { ...pull, isDraft: true }, { ...pull, reviewDecision: "approved" as const }].map(pullReviewWord)).toEqual([
    "Open",
    "Review required",
    "Draft",
    "Approved",
  ]);
});

test("evidence reads as a pill a kind, named when it is one pull request or issue", () => {
  const item = (kind: WorkEvidence["kind"], label: string | null = null): WorkEvidence => ({ kind, label, title: "A title", detail: "", opens: null });
  const pills = proofPills([item("session"), item("pull", "PR #63"), item("session"), item("lesson"), item("commit", "a1b2c3d"), item("issue", "#47"), item("issue", "#45")]);
  expect(pills.map((pill) => pill.label)).toEqual(["2 sessions", "PR #63", "1 lesson", "1 commit", "2 issues"]);
  expect(pills.map((pill) => pill.items.length)).toEqual([2, 1, 1, 1, 2]);
  expect(proofPills([])).toEqual([]);
});

test("only a short one-line command is shown whole, to be allowed where it is read", () => {
  const asks = (input: unknown) => wholeCommand({ input } as Parameters<typeof wholeCommand>[0]);
  expect(asks({ command: "  pnpm add zod " })).toBe("pnpm add zod");
  expect(asks({ command: `pnpm test && ${"x".repeat(160)}` })).toBeNull();
  expect(asks({ command: "pnpm test\nrm -rf ~/work" })).toBeNull();
  expect(asks({ command: "" })).toBeNull();
  expect(asks({ file_path: "/tmp/a.ts", old_string: "a", new_string: "b" })).toBeNull();
});

test("a command is shown whole only with all of the agent's reason for it", () => {
  const asks = (reason: string) => wholeCommand({ input: { command: "pnpm install" }, reason } as Parameters<typeof wholeCommand>[0]);
  expect(asks("The install needs the network.")).toBe("pnpm install");
  expect(asks("It needs the network. ".repeat(12))).toBeNull();
  expect(asks("It needs the network.\nIt also writes outside the project.")).toBeNull();
});

test("a brief goes after the person's own words, in place of another suggestion's brief, and is written once", () => {
  const [retry, guide] = ["Find why the retry gives up and fix it.", "Write the export format guide."];
  const briefs = [retry, guide];
  expect(withBrief("", retry, briefs)).toBe(retry);
  expect(withBrief(" Check the outbox first. ", retry, briefs)).toBe(`Check the outbox first.\n\n${retry}`);
  expect(withBrief(`Check the outbox first.\n\n${retry}`, retry, briefs)).toBe(`Check the outbox first.\n\n${retry}`);
  expect(withBrief(`${guide}\n`, retry, briefs)).toBe(retry);
  expect(withBrief(`Check the outbox first.\n\n${guide}`, retry, briefs)).toBe(`Check the outbox first.\n\n${guide}\n\n${retry}`);
});

test("suggestions are taken in turn from their projects, four at most", () => {
  const of = (projectId: string, ...titles: string[]) => titles.map((title) => ({ projectId, title }));
  const listed = suggestionsInTurn([...of("third", "Third A", "Third B"), ...of("second", "Second A"), ...of("first", "First A", "First B", "First C")]);
  expect(listed.map(({ title }) => title)).toEqual(["Third A", "Second A", "First A", "Third B"]);
  expect(suggestionsInTurn(of("first", "A", "B", "C", "D", "E")).map(({ title }) => title)).toEqual(["A", "B", "C", "D"]);
});

test("two projects on one repository list its pull requests once, under the first", () => {
  const read = (projectId: string, repository: string) => ({ projectId, repository });
  expect(oncePerRepository([read("a", "x"), read("b", "y"), read("c", "x")]).map((open) => open.projectId)).toEqual(["a", "b"]);
});

test("servers keep their rows while their share only moves under what a dot shows", () => {
  const server = (port: number, cpuPercent: number) => ({ port, cpuPercent });
  const ports = (servers: { port: number }[]) => servers.map(({ port }) => port);
  expect(ports(serversByLoad([server(5173, 0), server(3000, 0.4), server(6006, 0.1)]))).toEqual([3000, 5173, 6006]);
  expect(ports(serversByLoad([server(5173, 0.3), server(3000, 0), server(6006, 0.9)]))).toEqual([3000, 5173, 6006]);
  expect(ports(serversByLoad([server(5173, 3), server(3000, 0.4), server(6006, 112.5)]))).toEqual([6006, 5173, 3000]);
});

test("amounts read at a glance", () => {
  expect([0, 250, 59_000, 60_000, 3_840_000].map(elapsedWords)).toEqual(["0s", "0s", "59s", "1m", "1h 4m"]);
  expect([0, 0.4, 3, 12, 96, 340].map(meterDots)).toEqual([0, 0, 1, 1, 10, 10]);
  expect([620 * 1_048_576, 2.1 * 1_073_741_824].map(memoryWords)).toEqual(["620 MB", "2.1 GB"]);
});
