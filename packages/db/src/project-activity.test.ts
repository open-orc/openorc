import { afterEach, expect, it } from "vitest";
import { ProjectActivityParams, ProjectsActivityParams, type HarnessId } from "@openorc/protocol";
import { Db } from "./database.js";
import { LedgerWriter } from "./ledger.js";
import { projectActivity, projectsActivity, recentlyWorkedProjects } from "./project-activity.js";
import { projects, runs, threads } from "./repos.js";

const databases: Db[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function fixture() {
  const db = Db.memory();
  databases.push(db);
  const writer = new LedgerWriter(db, { artifactThresholdBytes: 500 });
  const project = (name: string) => projects.insert(db, { name, rootPath: `/tmp/${name}`, gitRemote: null, defaultBranch: "main", settings: {} }).id;
  const thread = (projectId: string, agent: HarnessId) => threads.insert(db, { projectId, title: "Work", agent, model: null, mode: "act", permissionMode: "trusted" }).id;
  let count = 0;
  function turns(threadId: string, agent: HarnessId, times: number[], steps: number[] = []) {
    const runId = `run-${++count}`;
    runs.insert(db, { id: runId, taskId: null, threadId, agent, model: null, mode: "act", permissionMode: "trusted" });
    for (const ts of steps) writer.push({ type: "tool.completed", runId, ts, toolCallId: `call-${runId}-${ts}`, name: "Read", isError: false, output: "" });
    for (const ts of times) writer.push({ type: "turn.completed", runId, ts, turnId: `turn-${runId}-${ts}`, status: "success", durationMs: 1 });
    writer.flush();
  }
  return { db, project, thread, turns };
}

it("counts each day's finished turns, threads and agents in the project's own conversations, and every thread's steps", () => {
  const f = fixture();
  const mine = f.project("mine");
  const other = f.project("other");
  const codex = f.thread(mine, "codex");
  const claude = f.thread(mine, "claude");
  const child = f.thread(mine, "claude");
  threads.update(f.db, child, { parentThreadId: claude, parentRelation: "subagent" });
  const started = f.thread(mine, "codex");
  threads.update(f.db, started, { parentThreadId: claude, parentRelation: "started" });
  f.turns(codex, "codex", [5, 12, 13, 29], [11, 12, 26]);
  f.turns(claude, "claude", [14, 30, 2]);
  f.turns(child, "claude", [15, 16], [15, 15]);
  f.turns(started, "codex", [18]);
  f.turns(f.thread(other, "codex"), "codex", [12], [12]);

  const activity = projectActivity(f.db, ProjectActivityParams.parse({ id: mine, boundaries: [10, 20, 25, 30] }));

  expect(activity.days).toEqual([
    {
      turns: 4,
      steps: 4,
      threads: 3,
      agents: [
        { agent: "codex", turns: 3 },
        { agent: "claude", turns: 1 },
      ],
    },
    { turns: 0, steps: 0, threads: 0, agents: [] },
    { turns: 1, steps: 1, threads: 1, agents: [{ agent: "codex", turns: 1 }] },
  ]);
});

it("reads several projects as one, each day holding every named project's work and no other's", () => {
  const f = fixture();
  const [mine, yours, other] = [f.project("mine"), f.project("yours"), f.project("other")];
  f.turns(f.thread(mine, "codex"), "codex", [12, 15, 26], [11]);
  f.turns(f.thread(yours, "claude"), "claude", [13], [14, 27]);
  f.turns(f.thread(other, "codex"), "codex", [12], [12]);

  const activity = projectsActivity(f.db, ProjectsActivityParams.parse({ ids: [mine, yours], boundaries: [10, 20, 30] }));

  expect(activity.days).toEqual([
    {
      turns: 3,
      steps: 2,
      threads: 2,
      agents: [
        { agent: "codex", turns: 2 },
        { agent: "claude", turns: 1 },
      ],
    },
    { turns: 1, steps: 1, threads: 1, agents: [{ agent: "codex", turns: 1 }] },
  ]);
});

it("names the listed projects whose agents finished a turn since a time, the most recently worked first", () => {
  const f = fixture();
  const [earlier, later, quiet, removed, idle] = [f.project("earlier"), f.project("later"), f.project("quiet"), f.project("removed"), f.project("idle")];
  f.turns(f.thread(earlier, "claude"), "claude", [40, 120]);
  f.turns(f.thread(later, "codex"), "codex", [150]);
  f.turns(f.thread(later, "codex"), "codex", [60]);
  f.turns(f.thread(quiet, "claude"), "claude", [90]);
  f.turns(f.thread(removed, "claude"), "claude", [200]);
  projects.setListed(f.db, removed, false);
  // A thread that never ran, and one whose only turn has not finished, are no work done.
  f.thread(idle, "claude");
  f.turns(f.thread(idle, "claude"), "claude", []);

  expect(recentlyWorkedProjects(f.db, 100)).toEqual([later, earlier]);
  expect(recentlyWorkedProjects(f.db, 50)).toEqual([later, earlier, quiet]);
});

it("leaves out a project whose threads have not moved since that time", () => {
  const f = fixture();
  const stale = f.project("stale");
  const thread = f.thread(stale, "claude");
  f.turns(thread, "claude", [500]);
  f.db.stmt("UPDATE threads SET last_activity_at = 400 WHERE id = ?").run(thread);

  expect(recentlyWorkedProjects(f.db, 450)).toEqual([]);
  expect(recentlyWorkedProjects(f.db, 400)).toEqual([stale]);
});
