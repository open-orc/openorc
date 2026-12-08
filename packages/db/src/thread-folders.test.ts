import { expect, it } from "vitest";
import { Db } from "./database.js";
import { projects, threads } from "./repos.js";
import { threadFolders } from "./thread-folders.js";

function fixture() {
  const db = Db.memory();
  const project = projects.insert(db, { name: "demo", rootPath: "/tmp/demo", gitRemote: null, defaultBranch: "main", settings: {} });
  const thread = (title: string, createdAt: number) => threads.insert(db, { projectId: project.id, title, agent: "claude", model: null, mode: "act", permissionMode: "trusted", createdAt }).id;
  return { db, project, thread };
}

it("lists each worktree once, under the thread it was made for, and no thread working in its project's folder", () => {
  const { db, project, thread } = fixture();
  thread("In the checkout", 1);
  const first = thread("Made the worktree", 2);
  const fork = thread("Fork", 3);
  const helper = thread("Helper", 4);
  const other = thread("Another worktree", 5);
  threads.update(db, first, { worktreePath: "/tmp/worktrees/one" });
  threads.update(db, fork, { worktreePath: "/tmp/worktrees/one" });
  threads.update(db, helper, { worktreePath: "/tmp/worktrees/two", parentThreadId: other, parentRelation: "subagent" });
  threads.update(db, other, { worktreePath: "/tmp/worktrees/two" });

  expect(threadFolders(db)).toEqual([
    { path: "/tmp/worktrees/one", projectId: project.id, threadId: first },
    { path: "/tmp/worktrees/two", projectId: project.id, threadId: other },
  ]);
});

it("names the open thread of a shared worktree before an archived one made earlier", () => {
  const { db, thread } = fixture();
  const archived = thread("Archived", 1);
  const open = thread("Open fork", 2);
  threads.update(db, archived, { worktreePath: "/tmp/worktrees/one", archivedAt: 10 });
  threads.update(db, open, { worktreePath: "/tmp/worktrees/one" });

  expect(threadFolders(db).map((folder) => folder.threadId)).toEqual([open]);
});
