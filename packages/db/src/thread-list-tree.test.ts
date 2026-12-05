import { performance } from "node:perf_hooks";
import { expect, it } from "vitest";
import { Db } from "./database.js";
import { projects, runs, threads } from "./repos.js";
import { subagents } from "./subagents.js";

it("pages a large native-agent forest without rescanning every child for each parent", () => {
  const db = Db.memory();
  try {
    const project = projects.insert(db, { name: "History", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
    const insert = db.stmt(`INSERT INTO threads (id, project_id, title, agent, mode, permission_mode, created_at, updated_at, last_activity_at, parent_thread_id, parent_relation)
      VALUES (?, ?, 'Thread', 'codex', 'act', 'autonomous', 1, 1, ?, ?, ?)`);
    db.transaction(() => {
      for (let i = 0; i < 12_000; i++) insert.run(`t${i}`, project.id, i, i % 5 ? `t${i - (i % 5)}` : null, i % 5 ? "subagent" : null);
    });
    const start = performance.now();
    const page = threads.list(db, { projectId: project.id, includeChildren: true, orderBy: "activity", limit: 13 });
    const duration = performance.now() - start;
    expect(page).toHaveLength(65);
    expect(page[0]?.id).toBe("t11999");
    // Indexed traversal is tens of milliseconds; the accidental relation-only scan took five seconds.
    expect(duration).toBeLessThan(500);
  } finally {
    db.close();
  }
});

function forest() {
  const db = Db.memory();
  const project = projects.insert(db, { name: "Pages", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
  const insert = (id: string, parent: string | null, createdAt: number, relation = "subagent") => {
    db.stmt(
      `INSERT INTO threads (id, project_id, title, agent, mode, permission_mode, created_at, updated_at, last_activity_at, parent_thread_id, parent_relation)
      VALUES (?, ?, ?, 'codex', 'act', 'autonomous', ?, 1, ?, ?, ?)`,
    ).run(id, project.id, id, createdAt, 1_000 - createdAt, parent, parent ? relation : null);
  };
  insert("root", null, 0);
  for (let i = 1; i <= 100; i++) insert(`c${i}`, "root", i);
  for (let i = 1; i <= 20; i++) insert(`g${i}`, "c1", i);
  const page = (extra: Parameters<typeof threads.list>[1] = {}) => threads.list(db, { projectId: project.id, includeChildren: true, limit: 12, ...extra });
  return { db, insert, page };
}

it("omits hidden children from the server payload, with a hidden count per parent and cumulative pages", () => {
  const { db, page } = forest();
  try {
    const first = page();
    expect(first.map((row) => row.id).sort()).toEqual(["c100", "c96", "c97", "c98", "c99", "root"]);
    expect(first.find((row) => row.id === "root")).toMatchObject({ hiddenChildren: 95, treeActivityAt: 1_000 });
    const next = page({ childLimits: { root: 17 } });
    expect(next).toHaveLength(18);
    expect(next.find((row) => row.id === "root")?.hiddenChildren).toBe(83);
    expect(next.some((row) => row.id === "g20")).toBe(false);
    expect(page({ includeChildren: false, excludeSubagents: true })).toHaveLength(1);
  } finally {
    db.close();
  }
});

it("fills a parent's first page with the threads you can talk to before its subagents", () => {
  const { db, insert, page } = forest();
  try {
    insert("mine", "root", -1, "started");
    const first = page();
    expect(first.map((row) => row.id).sort()).toEqual(["c100", "c97", "c98", "c99", "mine", "root"]);
    expect(first.find((row) => row.id === "root")?.hiddenChildren).toBe(96);
  } finally {
    db.close();
  }
});

it.each(["selected", "working", "waiting"] as const)("retains the older %s child and its ancestors at each depth", (reason) => {
  const { db, page } = forest();
  try {
    if (reason === "working") {
      for (const id of ["root", "g1"]) runs.insert(db, { id: `${id}-run`, threadId: id, taskId: null, agent: "codex", model: null, mode: "act", permissionMode: "autonomous" });
      subagents.insert(db, {
        threadId: "g1",
        runId: "g1-run",
        hostRunId: "root-run",
        rootThreadId: "root",
        nativeId: "native",
        toolCallId: "tool",
        taskId: null,
        agentType: "explore",
        prompt: "work",
        status: "running",
        result: null,
        startedAt: 1,
        endedAt: null,
      });
    }
    const queries = { selected: { selectedId: "g1" }, waiting: { attentionIds: ["g1"] }, working: {} };
    const rows = page(queries[reason]);
    expect(rows.map((row) => row.id)).toEqual(expect.arrayContaining(["root", "c1", "g1"]));
    expect(rows.find((row) => row.id === "root")?.hiddenChildren).toBe(94);
    expect(rows.find((row) => row.id === "c1")?.hiddenChildren).toBe(14);
    expect(rows.some((row) => row.id === "c2")).toBe(false);
    expect(rows.some((row) => row.id === "g2")).toBe(false);
  } finally {
    db.close();
  }
});

it("breaks equal start times by id and pages each parent independently", () => {
  const { db, insert, page } = forest();
  try {
    insert("a-tie", "root", 100);
    insert("z-tie", "root", 100);
    const rows = page({ selectedId: "c1", childLimits: { c1: 17 } });
    expect(rows.map((row) => row.id)).toEqual(expect.arrayContaining(["a-tie", "c100", "z-tie", "c99", "c98", "c1", "g4"]));
    expect(rows.find((row) => row.id === "root")?.hiddenChildren).toBe(96);
    expect(rows.find((row) => row.id === "c1")?.hiddenChildren).toBe(3);
    expect(rows.some((row) => row.id === "c97")).toBe(false);
  } finally {
    db.close();
  }
});

it("reads the threads started under a thread at any depth, put away too, each after its parent, and none of its agent's helpers", () => {
  const db = Db.memory();
  try {
    const project = projects.insert(db, { name: "Launch", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
    const make = (title: string, parent: string | null, relation: "started" | "subagent" | null, archivedAt: number | null = null) => {
      const made = threads.insert(db, { projectId: project.id, title, agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
      return parent ? threads.update(db, made.id, { parentThreadId: parent, parentRelation: relation, archivedAt }).id : made.id;
    };
    const root = make("Root", null, null);
    const copy = make("Copy", root, "started");
    make("Helper", root, "subagent");
    const links = make("Links", copy, "started", 5);
    const other = make("Other root", null, null);
    make("Not ours", other, "started");
    expect(threads.startedUnder(db, root).map((thread) => thread.title)).toEqual(["Copy", "Links"]);
    expect(threads.startedUnder(db, copy).map((thread) => thread.id)).toEqual([links]);
  } finally {
    db.close();
  }
});

it("pages roots newest first by when they started, without pins first, whatever their trees' latest work", () => {
  const db = Db.memory();
  try {
    const project = projects.insert(db, { name: "Created", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
    const insert = db.stmt(`INSERT INTO threads (id, project_id, title, agent, mode, permission_mode, created_at, updated_at, last_activity_at, parent_thread_id, parent_relation, pinned_at)
      VALUES (?, ?, ?, 'codex', 'act', 'autonomous', ?, 1, ?, ?, ?, ?)`);
    insert.run("old", project.id, "old", 1, 10, null, null, null);
    // The oldest root's subagent did the latest work of all.
    insert.run("old-child", project.id, "old-child", 2, 900, "old", "subagent", null);
    insert.run("pinned", project.id, "pinned", 5, 50, null, null, 3);
    insert.run("new", project.id, "new", 9, 20, null, null, null);
    const list = (extra: Parameters<typeof threads.list>[1]) => threads.list(db, { projectId: project.id, ...extra });
    const roots = (rows: readonly { id: string; parentThreadId?: string | null }[]) => rows.filter((row) => !row.parentThreadId).map((row) => row.id);
    expect(roots(list({ includeChildren: true, orderBy: "activity", limit: 1 }))).toEqual(["old"]);
    const created = list({ includeChildren: true, orderBy: "created" });
    expect(roots(created)).toEqual(["new", "pinned", "old"]);
    expect(created.find((row) => row.id === "old")).toMatchObject({ treeActivityAt: 900 });
    expect(created.map((row) => row.id)).toContain("old-child");
    const page = list({ includeChildren: true, orderBy: "created", limit: 2 });
    expect(page.map((row) => row.id)).toEqual(["new", "pinned"]);
    expect(list({ orderBy: "created", excludeSubagents: true }).map((row) => row.id)).toEqual(["new", "pinned", "old"]);
  } finally {
    db.close();
  }
});

it("reads a parent's unread sub thread along with it past its page, as it does one at work, but not a helper's", () => {
  const db = Db.memory();
  try {
    const project = projects.insert(db, { name: "Unread", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
    const insert = db.stmt(`INSERT INTO threads (id, project_id, title, agent, mode, permission_mode, created_at, updated_at, last_activity_at, seen_at, parent_thread_id, parent_relation)
      VALUES (?, ?, ?, 'codex', 'act', 'autonomous', ?, 1, ?, ?, ?, ?)`);
    insert.run("parent", project.id, "parent", 1, 100, 100, null, null);
    // Seven read sub threads, the oldest two past the parent's page of five.
    for (let i = 1; i <= 7; i++) insert.run(`read-${i}`, project.id, `read-${i}`, 10 + i, 10 + i, 10 + i, "parent", "started");
    // Older still: one never opened, one with work since it was read, and a helper's unread result.
    insert.run("never-opened", project.id, "never-opened", 2, 2, null, "parent", "started");
    insert.run("new-work", project.id, "new-work", 3, 50, 40, "parent", "started");
    insert.run("helper", project.id, "helper", 4, 60, null, "parent", "subagent");
    const rows = threads.list(db, { projectId: project.id, includeChildren: true, orderBy: "activity", limit: 12 });
    expect(rows.map((row) => row.id).sort()).toEqual(["never-opened", "new-work", "parent", "read-3", "read-4", "read-5", "read-6", "read-7"]);
    expect(rows.find((row) => row.id === "parent")?.hiddenChildren).toBe(3);
  } finally {
    db.close();
  }
});

it("reads a parent's sub thread whose last run failed along with it past its page, read or not, at any depth, but not one that ran again since, nor a helper's", () => {
  const db = Db.memory();
  try {
    const project = projects.insert(db, { name: "Failed", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
    const insert = db.stmt(`INSERT INTO threads (id, project_id, title, agent, mode, permission_mode, created_at, updated_at, last_activity_at, seen_at, parent_thread_id, parent_relation)
      VALUES (?, ?, ?, 'codex', 'act', 'autonomous', ?, 1, ?, ?, ?, ?)`);
    const run = (id: string, threadId: string, startedAt: number, state: "error" | "success") => {
      runs.insert(db, { id, threadId, taskId: null, agent: "codex", model: null, mode: "act", permissionMode: "autonomous" });
      runs.update(db, id, { state });
      db.stmt("UPDATE runs SET started_at = ? WHERE id = ?").run(startedAt, id);
    };
    insert.run("parent", project.id, "parent", 1, 100, 100, null, null);
    // Seven read sub threads, the oldest two past the parent's page of five.
    for (let i = 1; i <= 7; i++) insert.run(`read-${i}`, project.id, `read-${i}`, 10 + i, 10 + i, 10 + i, "parent", "started");
    // Older still, every one read since its last work: one that failed weeks ago, one that failed and then ran again
    // well, and a helper whose run failed.
    insert.run("failed", project.id, "failed", 2, 2, 5, "parent", "started");
    run("failed-run", "failed", 2, "error");
    insert.run("ran-again", project.id, "ran-again", 3, 4, 5, "parent", "started");
    run("ran-again-1", "ran-again", 3, "error");
    run("ran-again-2", "ran-again", 4, "success");
    insert.run("helper", project.id, "helper", 4, 4, 5, "parent", "subagent");
    run("helper-run", "helper", 4, "error");
    // A read one under the oldest of the seven, which failed: it brings that sub thread with it.
    insert.run("failed-deep", project.id, "failed-deep", 6, 6, 7, "read-1", "started");
    run("failed-deep-run", "failed-deep", 6, "error");
    const rows = threads.list(db, { projectId: project.id, includeChildren: true, orderBy: "activity", limit: 12 });
    expect(rows.map((row) => row.id).sort()).toEqual(["failed", "failed-deep", "parent", "read-1", "read-3", "read-4", "read-5", "read-6", "read-7"]);
    expect(rows.find((row) => row.id === "parent")?.hiddenChildren).toBe(3);
    expect(rows.find((row) => row.id === "read-1")?.hiddenChildren).toBe(0);
  } finally {
    db.close();
  }
});
