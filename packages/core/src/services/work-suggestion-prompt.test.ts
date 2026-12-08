import { expect, it } from "vitest";
import { SUGGESTER, evidence, readSuggestions, suggestionPrompt } from "./work-suggestion-prompt.js";
import type { ProjectSignals } from "./work-suggestion-signals.js";

const nothing: ProjectSignals = { sessions: [], memories: [], tasks: [], threads: [], pulls: [], issues: [], commits: [] };
const SHA = "1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c";
/** One look with something of every kind in it. */
const signals: ProjectSignals = {
  sessions: [
    {
      day: "2026-01-03",
      request: "Fix the send retry",
      outcome: "Stopped at a failing test",
      open: ["The retry test", "The phone build"],
      threadId: "thread-phone",
      taskId: "task-notes",
      title: "Phone send",
    },
    { day: "2026-01-02", request: "", outcome: "Shipped", open: [], threadId: null, taskId: "task-notes", title: "Write the release notes" },
    { day: "2026-01-01", request: "Look into the queue", outcome: "", open: [], threadId: null, taskId: null, title: null },
  ],
  memories: [
    { id: "memory-token", type: "lesson", title: "Retries need a fresh token", body: "A reused token fails the second send" },
    { id: "memory-queue", type: "decision", title: "Sends go through one queue", body: "Two queues lost messages" },
  ],
  tasks: [
    { id: "task-notes", title: "Write the release notes", status: "in_progress" },
    { id: "task-retry", title: "Ship the retry fix", status: "review" },
  ],
  threads: [
    { id: "thread-phone", title: "Phone send", standing: "running" },
    { id: "thread-desktop", title: "Desktop send", standing: "failed" },
    { id: "thread-docs", title: "Docs", standing: "stopped" },
    { id: "thread-icons", title: "Icons", standing: "idle" },
  ],
  pulls: [
    { number: 61, title: "Retry the send once", draft: true, review: "changes_requested" },
    { number: 62, title: "Bump the SDK", draft: false, review: null },
    { number: 63, title: "Queue the sends", draft: false, review: "review_required" },
  ],
  issues: [
    { number: 45, title: "Send fails after a retry", url: "https://github.com/acme/app/issues/45", labels: ["bug", "phone"], day: "2026-01-01" },
    { number: 46, title: "Add a dark icon", url: "https://github.com/acme/app/issues/46", labels: [], day: "2025-12-30" },
  ],
  commits: [{ sha: SHA, subject: "fix: retry the send once", url: `https://github.com/acme/app/commit/${SHA}` }],
};

const work = (title: string, ...cited: string[]) => ({
  title,
  reason: "Four sessions hit the same failure.",
  why: "The send has failed after a retry in session after session and nobody finished the fix. Each failure costs the person a message. The issue is still open today.",
  evidence: cited,
  prompt: "Find why the send fails after a retry, fix it, and show a test that proves it.",
});
const reply = (...suggestions: unknown[]) => JSON.stringify({ suggestions });
/** What the one suggestion in a reply stands on, when it cites these tags. */
const stoodOn = (...cited: string[]) => readSuggestions(reply(work("Fix the send retry", ...cited)), signals)?.[0]?.evidence;

const ISSUE = { kind: "issue", label: "#45", title: "Send fails after a retry", detail: "bug, phone", opens: { what: "page", url: "https://github.com/acme/app/issues/45" } };
const PULL = { kind: "pull", label: "PR #61", title: "Retry the send once", detail: "Draft", opens: { what: "pull", number: 61 } };

it("writes each thing read as a line that opens with the tag the model cites it by, and leaves out a kind with nothing in it", () => {
  expect(evidence(signals)).toBe(
    [
      "## Recent sessions, the newest first",
      "- [S1] 2026-01-03 | Thread: Phone send | Asked: Fix the send retry | Ended: Stopped at a failing test | Left open: The retry test; The phone build",
      "- [S2] 2026-01-02 | Task: Write the release notes | Ended: Shipped",
      "- [S3] 2026-01-01 | Asked: Look into the queue",
      "",
      "## Lessons and decisions the project remembers",
      "- [M1] lesson: Retries need a fresh token | A reused token fails the second send",
      "- [M2] decision: Sends go through one queue | Two queues lost messages",
      "",
      "## Tasks not done",
      "- [T1] Write the release notes (in progress)",
      "- [T2] Ship the retry fix (in review)",
      "",
      "## Threads active this week",
      "- [H1] Phone send (at work now)",
      "- [H2] Desktop send (its last turn failed)",
      "- [H3] Docs (the person stopped it)",
      "- [H4] Icons",
      "",
      "## Open pull requests",
      "- [PR #61] Retry the send once (draft, changes requested)",
      "- [PR #62] Bump the SDK",
      "- [PR #63] Queue the sends (waiting for review)",
      "",
      "## Open issues",
      "- [#45] Send fails after a retry (labels: bug, phone; changed 2026-01-01)",
      "- [#46] Add a dark icon (changed 2025-12-30)",
      "",
      "## Latest commits, the newest first",
      "- [C1] fix: retry the send once",
    ].join("\n"),
  );
  expect(evidence({ ...nothing, commits: signals.commits })).toBe("## Latest commits, the newest first\n- [C1] fix: retry the send once");
});

it("names the project, the day and what was turned down in the request", () => {
  const read = evidence(signals);
  const prompt = suggestionPrompt({ project: "example-project", today: "2026-01-04", evidence: read, turnedDown: ["Add a dark icon", "Rewrite the docs"] });

  expect(prompt).toBe(
    [
      "Project: example-project",
      "Today: 2026-01-04",
      "",
      "# Evidence",
      "",
      read,
      "",
      "# Turned down",
      "",
      "The person turned this work down. Do not suggest it again:",
      "- Add a dark icon",
      "- Rewrite the docs",
      "",
      "Name the work most worth starting next in example-project.",
    ].join("\n"),
  );
  expect(suggestionPrompt({ project: "example-project", today: "2026-01-04", evidence: read, turnedDown: [] })).not.toContain("Turned down");
});

it("asks for JSON, for tags as evidence and for the limits the list is drawn to, with no em dash of its own", () => {
  expect(SUGGESTER).toContain("at most 4 pieces of work");
  expect(SUGGESTER).toContain("in 2 to 4 sentences and under 600 characters");
  expect(SUGGESTER).toContain("the tags of the 1 to 6 lines it stands on most");
  expect(SUGGESTER).toContain('{"suggestions":[{"title":string,"reason":string,"why":string,"evidence":string[],"prompt":string}]}');
  expect(SUGGESTER).not.toContain("proofs");
  expect(SUGGESTER).not.toContain("\u2014");
});

it("reads the suggestions out of a reply, past a code fence, with their em dashes turned to commas", () => {
  const said = {
    ...work("Fix the send retry", "[#45]"),
    reason: "Four sessions hit it \u2014 none fixed it.",
    why: "The send fails after every retry \u2014 and the issue is still open. Nobody has taken it on.",
  };
  const raw = `Here you go:\n\`\`\`json\n${reply(said)}\n\`\`\``;

  expect(readSuggestions(raw, signals)).toEqual([
    { ...said, reason: "Four sessions hit it, none fixed it.", why: "The send fails after every retry, and the issue is still open. Nobody has taken it on.", evidence: [ISSUE] },
  ]);
});

it("shows a session by where it ran and how it ended, and opens its thread, else its task, else nothing", () => {
  expect(stoodOn("[S1]", "[S2]", "[S3]")).toEqual([
    { kind: "session", label: null, title: "Phone send", detail: "Stopped at a failing test", opens: { what: "thread", threadId: "thread-phone" } },
    { kind: "session", label: null, title: "Write the release notes", detail: "Shipped", opens: { what: "task", taskId: "task-notes" } },
    { kind: "session", label: null, title: "Look into the queue", detail: "", opens: null },
  ]);
});

it("cuts short what a session shows: its request where it ran nowhere, and how it ended", () => {
  const nowhere = { open: [], threadId: null, taskId: null, title: null };
  const sessions = [
    { ...nowhere, day: "2026-01-03", request: `Fix ${"the send ".repeat(30)}`.trim(), outcome: `Stopped ${"again ".repeat(60)}`.trim() },
    { ...nowhere, day: "2026-01-02", request: "", outcome: "Shipped" },
  ];

  const [first, second] = readSuggestions(reply(work("Fix the send retry", "[S1]", "[S2]")), { ...nothing, sessions })![0]!.evidence;

  expect(first!.title).toHaveLength(120);
  expect(first!.title.endsWith("…")).toBe(true);
  expect(first!.detail).toHaveLength(200);
  expect(first!.detail.endsWith("…")).toBe(true);
  expect(second).toMatchObject({ title: "Session on 2026-01-02", detail: "Shipped" });
});

it("shows a lesson or decision in its own words, with nothing to open", () => {
  expect(stoodOn("[M1]", "[M2]")).toEqual([
    { kind: "lesson", label: null, title: "Retries need a fresh token", detail: "A reused token fails the second send", opens: null },
    { kind: "decision", label: null, title: "Sends go through one queue", detail: "Two queues lost messages", opens: null },
  ]);
});

it("shows a task by its status and a thread by how it stands, and opens each", () => {
  expect(stoodOn("[T1]", "[T2]")).toEqual([
    { kind: "task", label: null, title: "Write the release notes", detail: "In progress", opens: { what: "task", taskId: "task-notes" } },
    { kind: "task", label: null, title: "Ship the retry fix", detail: "In review", opens: { what: "task", taskId: "task-retry" } },
  ]);
  expect(stoodOn("[H1]", "[H2]", "[H3]", "[H4]")).toEqual([
    { kind: "thread", label: null, title: "Phone send", detail: "At work now", opens: { what: "thread", threadId: "thread-phone" } },
    { kind: "thread", label: null, title: "Desktop send", detail: "Its last turn failed", opens: { what: "thread", threadId: "thread-desktop" } },
    { kind: "thread", label: null, title: "Docs", detail: "Stopped", opens: { what: "thread", threadId: "thread-docs" } },
    { kind: "thread", label: null, title: "Icons", detail: "", opens: { what: "thread", threadId: "thread-icons" } },
  ]);
});

it("shows a pull request and an issue by number, with how the review stands or its labels, and opens each", () => {
  expect(stoodOn("[PR #61]", "[PR #62]", "[PR #63]")).toEqual([
    PULL,
    { kind: "pull", label: "PR #62", title: "Bump the SDK", detail: "", opens: { what: "pull", number: 62 } },
    { kind: "pull", label: "PR #63", title: "Queue the sends", detail: "Waiting for review", opens: { what: "pull", number: 63 } },
  ]);
  expect(stoodOn("[#45]", "[#46]")).toEqual([ISSUE, { kind: "issue", label: "#46", title: "Add a dark icon", detail: "", opens: { what: "page", url: "https://github.com/acme/app/issues/46" } }]);
  const reviewed: ProjectSignals = {
    ...nothing,
    pulls: [
      { number: 7, title: "Approved change", draft: false, review: "approved" },
      { number: 8, title: "Sent back", draft: false, review: "changes_requested" },
    ],
  };
  expect(readSuggestions(reply(work("Merge what is ready", "[PR #7]", "[PR #8]")), reviewed)![0]!.evidence.map((item) => item.detail)).toEqual(["Approved", "Changes requested"]);
});

it("shows a commit by its short id and subject, and opens its page where it has one", () => {
  expect(stoodOn("[C1]")).toEqual([{ kind: "commit", label: "1f2e3d4", title: "fix: retry the send once", detail: "", opens: { what: "page", url: `https://github.com/acme/app/commit/${SHA}` } }]);
  const local = { ...nothing, commits: [{ sha: SHA, subject: "fix: retry the send once", url: null }] };
  expect(readSuggestions(reply(work("Push the fix", "[C1]")), local)![0]!.evidence).toMatchObject([{ label: "1f2e3d4", opens: null }]);
});

it("takes a tag written without its brackets, its space or its capitals", () => {
  expect(stoodOn("#45", "pr #61", " [PR#62] ", "s1")?.map((item) => item.label ?? item.title)).toEqual(["#45", "PR #61", "PR #62", "Phone send"]);
});

it("drops a tag that names nothing read and a tag cited twice, keeping the order cited", () => {
  expect(stoodOn("[PR #61]", "[#450]", "[S9]", "[#45]", "PR #61", "[X1]", "4 sessions", "[#45]")).toEqual([PULL, ISSUE]);
});

it("keeps at most six pieces of evidence, the first cited", () => {
  expect(stoodOn("[S1]", "[M1]", "[T1]", "[H2]", "[PR #61]", "[#45]", "[C1]", "[M2]")?.map((item) => item.kind)).toEqual(["session", "lesson", "task", "thread", "pull", "issue"]);
});

it("drops a thread cited beside a session that ran in it, and keeps any other thread", () => {
  expect(stoodOn("[H1]", "[H2]", "[S1]")?.map((item) => `${item.kind}: ${item.title}`)).toEqual(["thread: Desktop send", "session: Phone send"]);
  expect(stoodOn("[H1]", "[S2]")?.map((item) => `${item.kind}: ${item.title}`)).toEqual(["thread: Phone send", "session: Write the release notes"]);
});

it("drops a malformed suggestion alone, and one left with no evidence the look read, and keeps the rest", () => {
  const raw = reply(
    work("Fix the send retry", "[#45]"),
    { title: "No reason given", why: work("x").why, evidence: ["[#45]"], prompt: "Find the cause and fix it for good." },
    "not a suggestion",
    { ...work("Give no case for it", "[#45]"), why: undefined },
    work("Cite nothing at all"),
    work("Cite what nobody read", "[#7]", "[S12]"),
    { ...work("Cite no list", "[#45]"), evidence: "[#45]" },
    { ...work("Say too little", "[#45]"), prompt: "Fix it." },
    { ...work("Merge the retry change"), evidence: [61, "[PR #61]", null] },
  );

  expect(readSuggestions(raw, signals)?.map((item) => item.title)).toEqual(["Fix the send retry", "Merge the retry change"]);
});

it("keeps four suggestions at most", () => {
  const raw = reply(...["One", "Two", "Three", "Four", "Five"].map((name) => work(`Do number ${name}`, "[#45]")));

  expect(readSuggestions(raw, signals)?.map((item) => item.title)).toEqual(["Do number One", "Do number Two", "Do number Three", "Do number Four"]);
});

it("tells an empty answer from no answer", () => {
  expect(readSuggestions(reply(), signals)).toEqual([]);
  expect(readSuggestions("I could not decide.", signals)).toBeNull();
  expect(readSuggestions('{"ideas":[]}', signals)).toBeNull();
  expect(readSuggestions(reply(work("Cite a number nobody read", "[#7]")), signals)).toBeNull();
  expect(readSuggestions(reply(work("Cite an issue when nothing was read", "[#45]")), nothing)).toBeNull();
});
