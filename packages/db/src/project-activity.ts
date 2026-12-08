import { HarnessId, WORKSPACE_ID, type ProjectActivity, type RpcParams } from "@openorc/protocol";
import { z } from "zod";
import type { Db } from "./database.js";

const Turn = z.object({ ts: z.number(), agent: z.string(), thread: z.string() });

/** The day a time falls in: the last boundary at or before it. */
function dayOf(boundaries: number[], ts: number): number {
  let low = 0;
  let high = boundaries.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (boundaries[middle]! <= ts) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Turns the project's agents finished and steps they took, by day. */
export function projectActivity(db: Db, { id, boundaries }: RpcParams<"projects.activity">): ProjectActivity {
  return projectsActivity(db, { ids: [id], boundaries });
}

/**
 * Turns the projects' agents finished and steps they took, by day, the projects read as one. A subagent's turns are
 * part of its parent's, so only the conversations a person or an agent started count turns; a subagent's steps are its
 * own, never repeated in its parent's events, so every thread counts steps. A forked thread resumes its agent's
 * session and copies neither.
 */
export function projectsActivity(db: Db, { ids, boundaries }: RpcParams<"projects.activityAcross">): ProjectActivity {
  const projects = JSON.stringify(ids);
  const days = boundaries.slice(0, -1).map(() => ({ turns: 0, steps: 0, threads: new Set<string>(), agents: new Map<HarnessId, number>() }));
  const start = boundaries[0]!;
  const end = boundaries.at(-1)!;
  const turns = db
    .stmt(
      `
    SELECT e.ts AS ts, r.agent AS agent, r.thread_id AS thread
    FROM threads t
    JOIN runs r ON r.thread_id = t.id
    JOIN events e ON e.run_id = r.id AND e.kind = 'turn.completed'
    WHERE t.project_id IN (SELECT value FROM json_each(?)) AND t.parent_relation IS NOT 'subagent' AND e.ts >= ? AND e.ts < ?
  `,
    )
    .iterate(projects, start, end);
  for (const record of turns) {
    const row = Turn.parse(record);
    const day = days[dayOf(boundaries, row.ts)]!;
    day.turns += 1;
    day.threads.add(row.thread);
    const agent = HarnessId.safeParse(row.agent);
    if (agent.success) day.agents.set(agent.data, (day.agents.get(agent.data) ?? 0) + 1);
  }
  // A busy project takes tens of thousands of steps a year; events_steps answers this from the index alone.
  const steps = db
    .stmt(
      `
    SELECT e.ts AS ts
    FROM threads t
    JOIN runs r ON r.thread_id = t.id
    JOIN events e ON e.run_id = r.id AND e.kind = 'tool.completed'
    WHERE t.project_id IN (SELECT value FROM json_each(?)) AND e.ts >= ? AND e.ts < ?
  `,
    )
    .iterate(projects, start, end);
  for (const record of steps) {
    const { ts } = record as { ts: number };
    days[dayOf(boundaries, ts)]!.steps += 1;
  }
  return {
    days: days.map((day) => ({
      turns: day.turns,
      steps: day.steps,
      threads: day.threads.size,
      agents: Array.from(day.agents, ([agent, turns]) => ({ agent, turns })).sort((a, b) => b.turns - a.turns),
    })),
  };
}

/**
 * The projects on the list whose agents finished a turn since `since`, the most recently worked first. Only threads that
 * moved since then are read, each run at its last turn alone, so a long history costs nothing. Workspace is no project.
 */
export function recentlyWorkedProjects(db: Db, since: number): string[] {
  const rows = db
    .stmt(
      `SELECT t.project_id AS id, MAX((SELECT e.ts FROM events e WHERE e.run_id = r.id AND e.kind = 'turn.completed' ORDER BY e.seq DESC LIMIT 1)) AS turned
       FROM threads t JOIN projects p ON p.id = t.project_id JOIN runs r ON r.thread_id = t.id
       WHERE t.last_activity_at >= ? AND p.removed_at IS NULL AND p.id != ?
       GROUP BY t.project_id HAVING turned >= ? ORDER BY turned DESC, id`,
    )
    .all(since, WORKSPACE_ID, since) as { id: string }[];
  return rows.map((row) => row.id);
}
