import { describe, expect, it } from "vitest";
import type { Project, Task, ThreadSummary } from "@openorc/protocol";
import { panelDirectory, tabsFor } from "./panel-tools";

const project = { id: "project", rootPath: "/repo" } as Project;
const task = { id: "task", worktreePath: null } as Task;
const thread = (worktreePath: string | null) => ({ id: "thread", workingDirectory: null, worktreePath }) as ThreadSummary;

describe("a task's panel folder", () => {
  it("is the worktree of the thread the task runs in", () => {
    expect(panelDirectory({ kind: "task", task, project, thread: thread("/worktrees/task") })).toBe("/worktrees/task");
  });

  it("is the project folder until that thread has a worktree, and for a task with no thread", () => {
    expect(panelDirectory({ kind: "task", task, project, thread: thread(null) })).toBe("/repo");
    expect(panelDirectory({ kind: "task", task, project })).toBe("/repo");
  });
});

describe("a thread's own tools", () => {
  const summary = { id: "thread", worktreePath: null, branch: null, orclingId: null } as ThreadSummary;

  it("lists a GitHub project's pull requests after its commits", () => {
    const tools = tabsFor({ kind: "thread", thread: summary, project: { ...project, gitRemote: "git@github.com:acme/studio.git" } });
    expect(tools.slice(tools.indexOf("commits"), tools.indexOf("commits") + 2)).toEqual(["commits", "pulls"]);
  });

  it("leaves them out where the project is not on GitHub, and puts them last where the thread has no commits of its own", () => {
    expect(tabsFor({ kind: "thread", thread: summary, project: { ...project, gitRemote: null } })).not.toContain("pulls");
    const detached = tabsFor({ kind: "thread", thread: { ...summary, worktreePath: "/w/pr-7" }, project: { ...project, gitRemote: "https://github.com/acme/studio" } });
    expect(detached.slice(-2)).toEqual(["pulls", "device"]);
  });
});
