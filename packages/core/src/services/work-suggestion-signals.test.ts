import { afterEach, expect, it } from "vitest";
import { Db, LedgerWriter, claudeAccounts, memories, projects, runs, summaries, tasks, threads } from "@openorc/db";
import type { OpenIssue } from "@openorc/git";
import { DEFAULT_CLAUDE_ACCOUNT, type AgentEvent, type MemoryType, type PullRequestSummary, type Task } from "@openorc/protocol";
import { AppSettingsService } from "./settings.js";
import { ACTIVE_MS, collectSignals, signatureOf, type SignalSources } from "./work-suggestion-signals.js";

const databases: Db[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const issue = (number: number, patch: Partial<OpenIssue> = {}): OpenIssue => ({
  number,
  title: "Send fails after a retry",
  url: `https://github.com/acme/app/issues/${number}`,
  labels: [],
  updatedAt: 0,
  ...patch,
});

const pullRequest = (number: number, patch: Partial<PullRequestSummary> = {}): PullRequestSummary => ({
  number,
  title: `Change ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  author: "sam",
  state: "open",
  isDraft: false,
  headRefName: `change-${number}`,
  baseRefName: "main",
  createdAt: 1,
  updatedAt: 2,
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  reviewDecision: null,
  labels: [],
  comments: 0,
  ...patch,
});

function fixture() {
  const db = Db.memory();
  databases.push(db);
  const writer = new LedgerWriter(db, { artifactThresholdBytes: 500 });
  const now = Date.now();
  const project = projects.insert(db, { name: "example-project", rootPath: "/tmp/example-project", gitRemote: "git@github.com:acme/app.git", defaultBranch: "main", settings: {} });
  const github = { pulls: [] as PullRequestSummary[], issues: [] as OpenIssue[] };
  const working = new Set<string>();
  const sources: SignalSources = {
    db,
    memory: { recentSummaries: (id, limit) => summaries.recent(db, id, limit), list: (id, options) => memories.list(db, { projectId: id, ...options }) },
    runs: { threadActivity: (id) => (working.has(id) ? "running" : "idle") },
    pullRequests: { list: async () => github.pulls, openIssues: async () => github.issues },
    commits: async () => [],
    now: () => now,
    networkWaitMs: 30,
  };
  let count = 0;
  /** Every row made is a millisecond newer than the one made before it. */
  let made = 0;
  /** A conversation, and with `ended` how its one turn ended. */
  function thread(title: string, ended?: Partial<Extract<AgentEvent, { type: "turn.completed" }>>, claudeAccountId?: string) {
    const { id } = threads.insert(db, { projectId: project.id, title, agent: "claude", model: null, mode: "act", permissionMode: "trusted", ...(claudeAccountId ? { claudeAccountId } : {}) });
    const runId = `run-${++count}`;
    runs.insert(db, { id: runId, taskId: null, threadId: id, agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
    if (ended) writer.push({ type: "turn.completed", runId, ts: now, turnId: `turn-${runId}`, status: "success", durationMs: 1, ...ended });
    writer.flush();
    // Threads alone go the other way, so they are listed in the order they were made.
    db.stmt("UPDATE threads SET last_activity_at = ? WHERE id = ?").run(now - count, id);
    return { id, runId };
  }
  /** A session's summary. `id` is the thread it is kept under, which a run started from the board has none of. */
  function session(of: { id: string | null; runId: string; taskId?: string }, request: string, open: string[] = []) {
    summaries.upsert(db, {
      runId: of.runId,
      taskId: of.taskId ?? null,
      threadId: of.id,
      projectId: project.id,
      request,
      workDone: "Tried a fix",
      outcome: "Stopped at a failing test",
      openItems: open,
      model: null,
    });
    db.stmt("UPDATE session_summaries SET created_at = ? WHERE run_id = ?").run(Date.UTC(2026, 0, 2) + ++made, of.runId);
  }
  function task(title: string, status: Task["status"], threadId?: string) {
    const { id } = tasks.insert(db, {
      projectId: project.id,
      title,
      spec: null,
      status,
      priority: "none",
      labels: [],
      workspaceMode: "current",
      baseRef: null,
      parentTaskId: null,
      ...(threadId ? { threadId } : {}),
    });
    db.stmt("UPDATE tasks SET updated_at = ? WHERE id = ?").run(now + ++made, id);
    return id;
  }
  function memory(type: MemoryType, title: string) {
    const { id } = memories.upsert(db, { projectId: project.id, type, title, body: `${title}, in full.`, source: "extraction" }).memory;
    db.stmt("UPDATE memories SET updated_at = ? WHERE id = ?").run(now + ++made, id);
    return id;
  }
  const collect = (account = DEFAULT_CLAUDE_ACCOUNT) => collectSignals(sources, project, account);
  return { db, now, project, sources, github, working, thread, session, task, memory, collect };
}

it("reads where a project stands from its sessions, memories, tasks, threads, GitHub and commits, with what names and opens each", async () => {
  const f = fixture();
  const phone = f.thread("Phone send", { status: "error" });
  f.session(phone, "Fix the   send retry\non phone", ["The retry test", "The phone build"]);
  const lesson = f.memory("lesson", "Retries need a fresh token");
  const decision = f.memory("decision", "Sends go through one queue");
  f.memory("preference", "Short commit subjects");
  const notes = f.task("Write the release notes", "in_progress");
  f.task("Ship the retry fix", "done");
  f.task("Old idea", "archived");
  f.github.pulls = [pullRequest(61, { title: "Retry the send once", isDraft: true, reviewDecision: "changes_requested" })];
  f.github.issues = [issue(45, { labels: ["bug"], updatedAt: Date.UTC(2026, 0, 1, 12) })];
  f.sources.commits = async (folder, limit) => [
    { sha: "1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c", subject: `fix: retry the send once in ${folder}`, pushed: true },
    { sha: "a1b2c3d4e5f60718a1b2c3d4e5f60718a1b2c3d4", subject: `the newest ${limit}`, pushed: false },
  ];

  expect(await f.collect()).toEqual({
    sessions: [
      {
        day: "2026-01-02",
        request: "Fix the send retry on phone",
        outcome: "Stopped at a failing test",
        open: ["The retry test", "The phone build"],
        threadId: phone.id,
        taskId: null,
        title: "Phone send",
      },
    ],
    memories: [
      { id: decision, type: "decision", title: "Sends go through one queue", body: "Sends go through one queue, in full." },
      { id: lesson, type: "lesson", title: "Retries need a fresh token", body: "Retries need a fresh token, in full." },
    ],
    tasks: [{ id: notes, title: "Write the release notes", status: "in_progress" }],
    threads: [{ id: phone.id, title: "Phone send", standing: "failed" }],
    pulls: [{ number: 61, title: "Retry the send once", draft: true, review: "changes_requested" }],
    issues: [{ number: 45, title: "Send fails after a retry", url: "https://github.com/acme/app/issues/45", labels: ["bug"], day: "2026-01-01" }],
    commits: [
      {
        sha: "1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c",
        subject: "fix: retry the send once in /tmp/example-project",
        url: "https://github.com/acme/app/commit/1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c",
      },
      { sha: "a1b2c3d4e5f60718a1b2c3d4e5f60718a1b2c3d4", subject: "the newest 15", url: null },
    ],
  });
});

it("says where each session ran and what that is called: its thread, else its task, else nowhere", async () => {
  const f = fixture();
  const task = f.task("Ship the retry fix", "review");
  const thread = f.thread("Phone send");
  f.session({ ...thread, taskId: task }, "Fix the send retry");
  f.session({ id: null, runId: f.thread("A board run").runId, taskId: task }, "Try the fix again");
  f.session({ id: null, runId: f.thread("A run of its own").runId }, "Look into the queue");

  const places = (await f.collect()).sessions.map(({ request, threadId, taskId, title }) => ({ request, threadId, taskId, title }));

  expect(places).toEqual([
    { request: "Look into the queue", threadId: null, taskId: null, title: null },
    { request: "Try the fix again", threadId: null, taskId: task, title: "Ship the retry fix" },
    { request: "Fix the send retry", threadId: thread.id, taskId: task, title: "Phone send" },
  ]);
});

it("gives a commit no page when the project is not on GitHub", async () => {
  const f = fixture();
  f.sources.commits = async () => [{ sha: "1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c", subject: "fix: retry the send once", pushed: true }];
  const elsewhere = { ...f.project, gitRemote: "https://gitlab.com/acme/app.git" };

  expect((await collectSignals(f.sources, elsewhere, DEFAULT_CLAUDE_ACCOUNT)).commits).toEqual([{ sha: "1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c", subject: "fix: retry the send once", url: null }]);
  expect((await collectSignals(f.sources, { ...f.project, gitRemote: null }, DEFAULT_CLAUDE_ACCOUNT)).commits).toMatchObject([{ url: null }]);
});

it("says how each thread active in the last week stands, and leaves out older threads and subagents", async () => {
  const f = fixture();
  f.working.add(f.thread("At work", { status: "error" }).id);
  f.thread("Failed", { status: "error" });
  f.thread("Out of turns", { status: "max_turns" });
  f.thread("Stopped", { status: "cancelled" });
  f.thread("Parked on a question", { status: "cancelled", parked: true });
  f.thread("At its usage limit", { status: "cancelled", limited: true });
  f.thread("Done", { status: "success" });
  f.thread("Never ran");
  f.db.stmt("UPDATE threads SET last_activity_at = ? WHERE id = ?").run(f.now - ACTIVE_MS - 1, f.thread("Last month", { status: "error" }).id);
  threads.update(f.db, f.thread("A helper", { status: "error" }).id, { parentThreadId: f.thread("Parent").id, parentRelation: "subagent" });

  expect((await f.collect()).threads.map(({ title, standing }) => ({ title, standing }))).toEqual([
    { title: "At work", standing: "running" },
    { title: "Failed", standing: "failed" },
    { title: "Out of turns", standing: "failed" },
    { title: "Stopped", standing: "stopped" },
    { title: "Parked on a question", standing: "idle" },
    { title: "At its usage limit", standing: "idle" },
    { title: "Done", standing: "idle" },
    { title: "Never ran", standing: "idle" },
    { title: "Parent", standing: "idle" },
  ]);
});

it("bounds every kind of evidence and cuts long text short", async () => {
  const f = fixture();
  for (let index = 0; index < 22; index += 1) {
    f.session(f.thread(`Thread ${index}`), `Request ${index}`, ["one", "two", "three", "four", "five"]);
    f.memory("lesson", `Lesson ${index}`);
    f.task(`Task ${index}`, "backlog");
  }
  f.task("x".repeat(400), "review");
  f.github.pulls = Array.from({ length: 18 }, (_, index) => pullRequest(index + 1));
  f.github.issues = Array.from({ length: 24 }, (_, index) => issue(index + 1, { title: "y".repeat(300), labels: ["a", "b", "c", "d", "e", "f"] }));
  f.sources.commits = async () => Array.from({ length: 30 }, (_, index) => ({ sha: String(index).padStart(40, "0"), subject: `commit ${index}`, pushed: true }));

  const signals = await f.collect();

  expect(Object.fromEntries(Object.entries(signals).map(([kind, list]) => [kind, list.length]))).toEqual({ sessions: 10, memories: 10, tasks: 20, threads: 20, pulls: 15, issues: 20, commits: 15 });
  expect(signals.sessions[0]!.open).toEqual(["one", "two", "three", "four"]);
  expect(signals.tasks[0]!.title).toHaveLength(120);
  expect(signals.tasks[0]!.title.endsWith("…")).toBe(true);
  expect(signals.issues[0]).toMatchObject({ labels: ["a", "b", "c", "d", "e"] });
  expect(signals.issues[0]!.title).toHaveLength(120);
});

it("reads a source that fails as nothing, and keeps what the others say", async () => {
  const f = fixture();
  f.session(f.thread("Phone send"), "Fix the send retry");
  f.task("Write the release notes", "backlog");
  f.sources.memory = {
    recentSummaries: () => {
      throw new Error("no summaries");
    },
    list: () => {
      throw new Error("no memories");
    },
  };
  f.sources.pullRequests = { list: () => Promise.reject(new Error("gh is not signed in")), openIssues: () => Promise.reject(new Error("gh is not signed in")) };
  f.sources.commits = () => Promise.reject(new Error("not a git repository"));

  expect(await f.collect()).toEqual({
    sessions: [],
    memories: [],
    tasks: [{ id: expect.any(String), title: "Write the release notes", status: "backlog" }],
    threads: [{ id: expect.any(String), title: "Phone send", standing: "idle" }],
    pulls: [],
    issues: [],
    commits: [],
  });

  f.sources.runs = {
    threadActivity: () => {
      throw new Error("no runs");
    },
  };
  expect(await f.collect()).toMatchObject({ threads: [], tasks: [{ title: "Write the release notes" }] });
});

it("goes on without GitHub when it does not answer in time", async () => {
  const f = fixture();
  f.task("Write the release notes", "backlog");
  f.sources.pullRequests = { list: () => new Promise(() => undefined), openIssues: () => new Promise(() => undefined) };

  expect(await f.collect()).toMatchObject({ pulls: [], issues: [], tasks: [{ title: "Write the release notes" }] });
});

it("keeps another Claude account's sessions, tasks and threads out while accounts are kept separate", async () => {
  const f = fixture();
  const client = claudeAccounts.add(f.db, "Client").id;
  const mine = f.thread("On the CLI login", { status: "success" });
  const theirs = f.thread("On the client account", { status: "error" }, client);
  f.session(mine, "Rotate the deploy keys");
  f.session(theirs, "Send the client the invoice");
  f.task("Rotate the keys", "backlog", mine.id);
  f.task("Invoice the client", "backlog", theirs.id);
  f.task("Nobody's yet", "backlog");
  const seen = async (account: string) => {
    const signals = await f.collect(account);
    return { sessions: signals.sessions.map((row) => row.request), tasks: signals.tasks.map((row) => row.title).sort(), threads: signals.threads.map((row) => row.title) };
  };

  expect(await seen(client)).toEqual({
    sessions: ["Send the client the invoice", "Rotate the deploy keys"],
    tasks: ["Invoice the client", "Nobody's yet", "Rotate the keys"],
    threads: ["On the CLI login", "On the client account"],
  });

  new AppSettingsService(f.db).set({ claudeAccountsSeparate: true });
  expect(await seen(client)).toEqual({ sessions: ["Send the client the invoice"], tasks: ["Invoice the client", "Nobody's yet"], threads: ["On the client account"] });
  expect(await seen(DEFAULT_CLAUDE_ACCOUNT)).toEqual({ sessions: ["Rotate the deploy keys"], tasks: ["Nobody's yet", "Rotate the keys"], threads: ["On the CLI login"] });
});

it("names the same evidence the same way, and changed evidence another way", async () => {
  const f = fixture();
  f.task("Write the release notes", "backlog");
  const before = signatureOf(await f.collect());

  expect(signatureOf(await f.collect())).toBe(before);

  f.github.issues = [issue(45)];
  expect(signatureOf(await f.collect())).not.toBe(before);
});
