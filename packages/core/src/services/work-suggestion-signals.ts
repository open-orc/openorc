import { createHash } from "node:crypto";
import { listEvents, runs, tasks, threads, type Db } from "@openorc/db";
import { commitPage } from "@openorc/git";
import type { Commit, Project, PullRequestSummary, SessionSummary, Task, Thread } from "@openorc/protocol";
import { accountReach, listedAccount, reachesSession, reachesTask } from "./claude-account-separation.js";
import type { MemoryService } from "./memory.js";
import type { PullRequestService } from "./pull-requests.js";
import type { RunService } from "./runs.js";

/** A thread counts as active for this long after it last moved. */
export const ACTIVE_MS = 7 * 24 * 60 * 60_000;
/** How long a read of GitHub may take before the look goes on without it. */
const NETWORK_WAIT_MS = 8_000;
/** The most of each kind of evidence one look reads. */
const MOST = { sessions: 10, memories: 10, tasks: 20, threads: 20, pulls: 15, issues: 20, commits: 15 } as const;
const NOT_DONE: Task["status"][] = ["proposed", "backlog", "in_progress", "review"];

/** How an active thread stands: at work now, its last turn failed, the person stopped it, or none of these. */
export type ThreadStanding = "running" | "failed" | "stopped" | "idle";

/** Where a session ran, and what that place is called. */
export interface SessionPlace {
  /** Its thread. Null when it ran in none that is still there. */
  threadId: string | null;
  /** Its task. Null when it worked on none that is still there. */
  taskId: string | null;
  /** The thread's title, else the task's. Null with neither. */
  title: string | null;
}

/**
 * What one look at a project reads. Every list is bounded and its texts are cut short, and a list that could not be
 * read is empty, so a missing source never costs the look the others. Each thing read keeps what names and opens it.
 */
export interface ProjectSignals {
  /** Recent sessions, the newest first: what each was asked, how it ended, what it left open and where it ran. */
  sessions: (SessionPlace & { day: string; request: string; outcome: string; open: string[] })[];
  /** The lessons and decisions the project remembers, the most recently changed first. */
  memories: { id: string; type: "lesson" | "decision"; title: string; body: string }[];
  /** Tasks not done, the most recently changed first. */
  tasks: { id: string; title: string; status: Task["status"] }[];
  /** Threads that moved in the last week, the most recent first. */
  threads: { id: string; title: string; standing: ThreadStanding }[];
  pulls: { number: number; title: string; draft: boolean; review: PullRequestSummary["reviewDecision"] }[];
  issues: { number: number; title: string; url: string; labels: string[]; day: string }[];
  /** The latest commits, the newest first. `url` is a commit's page on GitHub, or null while GitHub does not have it. */
  commits: { sha: string; subject: string; url: string | null }[];
}

export interface SignalSources {
  db: Db;
  memory: Pick<MemoryService, "recentSummaries" | "list">;
  runs: Pick<RunService, "threadActivity">;
  pullRequests: Pick<PullRequestService, "list" | "openIssues">;
  /** A folder's latest commits, the newest first, each with whether a branch on origin has it. */
  commits: (folder: string, limit: number) => Promise<(Pick<Commit, "sha" | "subject"> & { pushed: boolean })[]>;
  now: () => number;
  /** How long GitHub is waited for; the default suits a person waiting on nothing. */
  networkWaitMs?: number;
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

/** One line of evidence: its whitespace folded, and cut at `max` characters. */
export function line(text: string, max: number): string {
  const folded = text.replace(/\s+/g, " ").trim();
  return folded.length > max ? `${folded.slice(0, max - 1).trimEnd()}…` : folded;
}

/** A source that fails reads as nothing. */
async function soft<T>(read: () => T[] | Promise<T[]>): Promise<T[]> {
  try {
    return await read();
  } catch {
    return [];
  }
}

/** A read of the network, which reads as nothing when it fails or has not answered in time. It is left to end on its own. */
function overNetwork<T>(waitMs: number, read: () => Promise<T[]>): Promise<T[]> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), waitMs);
    void soft(read).then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

/**
 * How a thread stands. A session left open when the app quit is recorded as failed, so a run's own state cannot tell a
 * failure from a quit: the last turn's ending can. A turn that only parked on a question or met a usage limit did not fail.
 */
function standing(sources: Pick<SignalSources, "db" | "runs">, thread: Thread): ThreadStanding {
  if (sources.runs.threadActivity(thread.id) !== "idle") return "running";
  const run = runs.listForThread(sources.db, thread.id).at(-1);
  const [turn] = run ? listEvents(sources.db, run.id, { kinds: ["turn.completed"], newest: true, limit: 1 }) : [];
  if (turn?.type !== "turn.completed" || turn.status === "success") return "idle";
  if (turn.status !== "cancelled") return "failed";
  return turn.parked || turn.limited ? "idle" : "stopped";
}

/** Where a session ran, read from the thread and task as they are now, so nothing read points at what is not there to open. */
function placeOf(db: Db, summary: Pick<SessionSummary, "threadId" | "taskId">): SessionPlace {
  const thread = summary.threadId ? threads.get(db, summary.threadId) : null;
  const task = summary.taskId ? tasks.get(db, summary.taskId) : null;
  const title = thread?.title ?? task?.title;
  return { threadId: thread?.id ?? null, taskId: task?.id ?? null, title: title === undefined ? null : line(title, 120) };
}

/**
 * Reads where a project stands, as the Claude account `account` may see it: while accounts are kept separate, another
 * account's sessions, tasks and threads stay out of what its model is given.
 */
export async function collectSignals(sources: SignalSources, project: Project, account: string): Promise<ProjectSignals> {
  const { db, memory, pullRequests } = sources;
  const reach = accountReach(db, account);
  const waitMs = sources.networkWaitMs ?? NETWORK_WAIT_MS;
  const since = sources.now() - ACTIVE_MS;
  const [sessions, memories, open, active, pulls, issues, commits] = await Promise.all([
    soft(() =>
      memory
        .recentSummaries(project.id, MOST.sessions)
        .filter((summary) => reachesSession(db, reach, summary))
        .map((summary) => ({
          day: day(summary.createdAt),
          request: line(summary.request, 200),
          outcome: line(summary.outcome, 300),
          open: summary.openItems.slice(0, 4).map((item) => line(item, 160)),
          ...placeOf(db, summary),
        })),
    ),
    soft(() =>
      memory
        .list(project.id, { types: ["lesson", "decision"], statuses: ["active"], limit: MOST.memories })
        .flatMap(({ id, type, title, body }) => (type === "lesson" || type === "decision" ? [{ id, type, title: line(title, 100), body: line(body, 300) }] : [])),
    ),
    soft(() =>
      tasks
        .list(db, { projectId: project.id, statuses: NOT_DONE })
        .filter((task) => reachesTask(db, reach, task))
        .slice(0, MOST.tasks)
        .map(({ id, title, status }) => ({ id, title: line(title, 120), status })),
    ),
    soft(() =>
      threads
        .list(db, { projectId: project.id, orderBy: "activity", excludeSubagents: true, limit: MOST.threads, ...listedAccount(db, account) })
        .filter((thread) => thread.lastActivityAt >= since)
        .map((thread) => ({ id: thread.id, title: line(thread.title, 120), standing: standing(sources, thread) })),
    ),
    overNetwork(waitMs, async () =>
      (await pullRequests.list(project.id, "open"))
        .slice(0, MOST.pulls)
        .map(({ number, title, isDraft, reviewDecision }) => ({ number, title: line(title, 120), draft: isDraft, review: reviewDecision })),
    ),
    overNetwork(waitMs, async () =>
      (await pullRequests.openIssues(project.id))
        .slice(0, MOST.issues)
        .map(({ number, title, url, labels, updatedAt }) => ({ number, title: line(title, 120), url, labels: labels.slice(0, 5).map((label) => line(label, 30)), day: day(updatedAt) })),
    ),
    soft(async () =>
      (await sources.commits(project.rootPath, MOST.commits))
        .slice(0, MOST.commits)
        .map(({ sha, subject, pushed }) => ({ sha, subject: line(subject, 120), url: pushed && project.gitRemote ? commitPage(project.gitRemote, sha) : null })),
    ),
  ]);
  return { sessions, memories, tasks: open, threads: active, pulls, issues, commits };
}

/** Names what a look read, so the same evidence is told from changed evidence without keeping any of it. */
export function signatureOf(signals: ProjectSignals): string {
  return createHash("sha256").update(JSON.stringify(signals)).digest("hex");
}

/** Whether a look found nothing at all to stand a suggestion on. */
export function nothingRead(signals: ProjectSignals): boolean {
  return Object.values(signals).every((list) => list.length === 0);
}
