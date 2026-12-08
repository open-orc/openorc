import { DEFAULT_CLAUDE_ACCOUNT, defaultOrclingLook, WORKSPACE_ID } from "@openorc/protocol";
import { expect, it } from "vitest";
import { Db } from "./database.js";
import { orclingGroups, orclings } from "./orclings.js";
import { projects, threads } from "./repos.js";

it("reads a root's tree as its list does: its helpers and the open threads started under it, with their latest work", () => {
  const db = Db.memory();
  try {
    const project = projects.insert(db, { name: "Family", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
    const insert = (id: string, at: number, parent: string | null = null, relation: "started" | "subagent" | null = null, archivedAt: number | null = null) =>
      db
        .stmt(
          `INSERT INTO threads (id, project_id, title, agent, mode, permission_mode, created_at, updated_at, last_activity_at, parent_thread_id, parent_relation, archived_at)
          VALUES (?, ?, ?, 'codex', 'act', 'autonomous', 1, 1, ?, ?, ?, ?)`,
        )
        .run(id, project.id, id, at, parent, relation, archivedAt);
    insert("root", 10);
    insert("helper", 20, "root", "subagent");
    insert("under helper", 40, "helper", "started");
    insert("started", 30, "root", "started");
    // Resolved on its own, it stands apart: its later work is not the root's.
    insert("apart", 90, "root", "started", 50);
    insert("under apart", 80, "apart", "started");
    insert("other root", 70);

    const tree = threads.tree(db, "root");
    expect(tree.ids.sort()).toEqual(["helper", "root", "started", "under helper"]);
    expect(tree.latest).toBe(40);
    const listed = threads.list(db, { projectId: project.id, includeChildren: true, filter: "active" }).find((row) => row.id === "root");
    expect(listed?.treeActivityAt).toBe(tree.latest);
  } finally {
    db.close();
  }
});

it("says which threads under a reopened one came back with it, so what waited in them can go out", () => {
  const db = Db.memory();
  try {
    const project = projects.insert(db, { name: "Family", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
    const insert = (title: string, parent: string | null = null, relation: "started" | "subagent" | null = null) => {
      const row = threads.insert(db, { projectId: project.id, title, agent: "codex", model: null, mode: "act", permissionMode: "autonomous" });
      return parent ? threads.update(db, row.id, { parentThreadId: parent, parentRelation: relation }) : row;
    };
    const root = insert("root");
    const started = insert("started", root.id, "started");
    const below = insert("below", started.id, "started");
    insert("helper", root.id, "subagent");
    const apart = insert("apart", root.id, "started");
    threads.resolve(db, apart.id, 1);
    threads.resolve(db, root.id, 2);

    expect(threads.reopen(db, root.id).sort()).toEqual([started.id, below.id].sort());
    expect(threads.get(db, apart.id)?.archivedAt).toBe(1);
    expect(threads.reopen(db, root.id)).toEqual([]);
  } finally {
    db.close();
  }
});

/** A project with threads to place, each made by a short call. */
function family() {
  const db = Db.memory();
  const project = projects.insert(db, { name: "Family", rootPath: "/repo", gitRemote: null, defaultBranch: null, settings: {} });
  const other = projects.insert(db, { name: "Other", rootPath: "/other", gitRemote: null, defaultBranch: null, settings: {} });
  const insert = (title: string, { parent, relation = "started", projectId = project.id, at = 1 }: { parent?: string; relation?: "started" | "subagent"; projectId?: string; at?: number } = {}) => {
    const row = threads.insert(db, { projectId, title, agent: "codex", model: null, mode: "act", permissionMode: "autonomous" });
    db.stmt("UPDATE threads SET last_activity_at = ? WHERE id = ?").run(at, row.id);
    return parent ? threads.update(db, row.id, { parentThreadId: parent, parentRelation: relation }) : threads.get(db, row.id)!;
  };
  return { db, project, other, insert };
}

it("lists the roots a project's group shows in its own rows, newest work first, the threads under them and those held apart left out", () => {
  const { db, project, other, insert } = family();
  try {
    const now = 1_000;
    const root = insert("root", { at: 30 });
    insert("started", { parent: root.id });
    const helper = insert("helper", { parent: root.id, relation: "subagent" });
    insert("under helper", { parent: helper.id });
    threads.update(db, insert("pinned child", { parent: root.id }).id, { pinnedAt: 5 });
    const pinned = insert("pinned");
    threads.update(db, pinned.id, { pinnedAt: 5 });
    // Pinned draws a thread started under a pinned one beneath it, so it is not in the rows; a snoozed one's stands there.
    insert("under pinned", { parent: pinned.id, at: 20 });
    const sleeping = insert("snoozed with a sub thread");
    threads.update(db, sleeping.id, { snoozedUntil: now + 1 });
    const underSnoozed = insert("under snoozed", { parent: sleeping.id, at: 20 });
    threads.update(db, insert("snoozed").id, { snoozedUntil: now + 1 });
    const woken = insert("woken", { at: 10 });
    threads.update(db, woken.id, { snoozedUntil: now - 1 });
    // Resolved with its parent, then brought back alone, it stands on its own.
    const resolved = insert("resolved");
    const reopened = insert("reopened under a resolved one", { parent: resolved.id, at: 15 });
    threads.resolve(db, resolved.id, 2);
    threads.update(db, reopened.id, { archivedAt: null });
    insert("elsewhere", { projectId: other.id });
    const home = insert("an Orcling's own chat");
    const settings = { agent: "claude", model: "fixture", effort: null, fastMode: false } as const;
    orclings.insert(db, { id: "gloop", threadId: home.id, draft: { name: "Gloop", look: defaultOrclingLook, settings, permission: "approve", claudeAccountId: DEFAULT_CLAUDE_ACCOUNT } });
    const startedFromHome = insert("started from an Orcling's chat", { parent: home.id, at: 25 });
    orclingGroups.create(db, insert("a group chat").id, [], null);

    expect(threads.listedRoots(db, project.id, now)).toEqual([root.id, startedFromHome.id, underSnoozed.id, reopened.id, woken.id]);
    expect(threads.listedRoots(db, other.id, now)).toHaveLength(1);
    expect(threads.listedRoots(db, "no such project", now)).toEqual([]);
  } finally {
    db.close();
  }
});

it("lists the Workspace's own threads under No project", () => {
  const { db, insert } = family();
  try {
    projects.insert(db, { name: "Workspace", rootPath: "/workspace", gitRemote: null, defaultBranch: null, settings: {} });
    db.stmt("UPDATE projects SET id = ? WHERE name = 'Workspace'").run(WORKSPACE_ID);
    const loose = insert("loose", { projectId: WORKSPACE_ID });
    expect(threads.listedRoots(db, WORKSPACE_ID, 10)).toEqual([loose.id]);
  } finally {
    db.close();
  }
});

it("names what a resolve would take without taking it, then takes just that and says so", () => {
  const { db, insert } = family();
  try {
    const root = insert("root");
    const started = insert("started", { parent: root.id });
    const below = insert("below", { parent: started.id });
    insert("helper", { parent: root.id, relation: "subagent" });
    threads.update(db, insert("pinned", { parent: root.id }).id, { pinnedAt: 1 });
    const earlier = insert("earlier", { parent: root.id });
    threads.resolve(db, earlier.id, 1);

    const going = threads.resolvingWith(db, root.id, 5);
    expect(going.sort()).toEqual([root.id, started.id, below.id].sort());
    expect(threads.get(db, root.id)?.archivedAt).toBeNull();
    expect(threads.resolve(db, root.id, 5).sort()).toEqual(going);
    expect(going.map((id) => threads.get(db, id)?.archivedAt)).toEqual([5, 5, 5]);
    expect(threads.resolve(db, root.id, 6)).toEqual([]);
    expect(threads.resolvingWith(db, root.id, 6)).toEqual([]);
  } finally {
    db.close();
  }
});

it("names the helpers under threads at any depth, theirs too, and no thread started under one or apart", () => {
  const { db, insert } = family();
  try {
    const root = insert("root");
    const helper = insert("helper", { parent: root.id, relation: "subagent" });
    const helperOfHelper = insert("helper of the helper", { parent: helper.id, relation: "subagent" });
    const startedUnderHelper = insert("started under the helper", { parent: helper.id });
    const helperOfStarted = insert("helper of a thread started under the helper", { parent: startedUnderHelper.id, relation: "subagent" });
    const started = insert("started", { parent: root.id });
    const helperOfStartedChild = insert("helper of a started child", { parent: started.id, relation: "subagent" });
    insert("helper elsewhere", { parent: insert("another root").id, relation: "subagent" });

    expect(threads.subagentsUnder(db, [root.id]).sort()).toEqual([helper.id, helperOfHelper.id].sort());
    expect(threads.subagentsUnder(db, [root.id, started.id, startedUnderHelper.id]).sort()).toEqual([helper.id, helperOfHelper.id, helperOfStartedChild.id, helperOfStarted.id].sort());
    expect(threads.subagentsUnder(db, [])).toEqual([]);
  } finally {
    db.close();
  }
});
