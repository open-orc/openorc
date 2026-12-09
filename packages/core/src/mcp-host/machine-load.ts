import { availableParallelism } from "node:os";
import { type Db, retiredTeams, threads } from "@openorc/db";
import type { LoadJob, MachineLoad, McpHost, ThreadLoad } from "@openorc/mcp";
import { nodeSystem, type DeviceSystem } from "../devices/system.js";
import { JobRoom, type RoomClock } from "../services/job-room.js";
import { rememberedJobSizes } from "../services/job-sizes.js";
import { readMachineLoad, type MachineLoadReading, type RunningCommand } from "../services/machine-load.js";
import type { RunService } from "../services/runs.js";
import { reachesThread } from "../services/thread-agent-tools.js";
import type { Thread } from "@openorc/protocol";
import type { ThreadService } from "../services/threads.js";
import type { RunContext } from "./context.js";

type Dependencies = {
  db: Db;
  runService: Pick<RunService, "threadProcesses" | "atWork">;
  threadService: Pick<ThreadService, "sourceThreadFor">;
  assertRunAvailable: RunContext["assertRunAvailable"];
  projectFor: RunContext["projectFor"];
  system?: DeviceSystem;
  /** The computer's processor cores. ps tells a share of one of them; a job's share is told of them all. */
  cores?: number;
  clock?: RoomClock;
};

const gb = (bytes: number) => Math.round((bytes / 1024 ** 3) * 10) / 10;

/** "45s", "2m 10s", "1h 5m": the two largest parts say enough. */
function runningFor(seconds: number): string {
  const parts = [
    [Math.floor(seconds / 86_400), "d"],
    [Math.floor(seconds / 3600) % 24, "h"],
    [Math.floor(seconds / 60) % 60, "m"],
    [seconds % 60, "s"],
  ] as const;
  const from = parts.findIndex(([count]) => count > 0);
  if (from < 0) return "0s";
  return parts
    .slice(from, from + 2)
    .filter(([count]) => count > 0)
    .map(([count, unit]) => `${count}${unit}`)
    .join(" ");
}

/**
 * A thread the caller can message is told by name, so it can be asked how long it needs. Any other, such as another
 * project's, still weighs on the same computer, so it is counted without its name.
 */
function told(db: Db, runId: string, source: Thread | null, { memory, threads: costs }: MachineLoadReading, cores: number): MachineLoad {
  const job = (running: RunningCommand): LoadJob => ({
    name: running.name,
    memoryGb: gb(running.memoryBytes),
    cpuPercent: Math.min(100, Math.round(running.cpuPercent / cores)),
    runningFor: runningFor(running.runningSeconds),
  });
  const named: (ThreadLoad & { bytes: number })[] = [];
  const others = { count: 0, bytes: 0, jobs: [] as RunningCommand[] };
  for (const [id, cost] of costs ?? []) {
    const thread = threads.get(db, id);
    const reached = source && thread && (thread.id === source.id || reachesThread(db, runId, source, thread)) && !retiredTeams.isHidden(db, id);
    if (reached) named.push({ id, title: thread.title, current: id === source.id, memoryGb: gb(cost.memoryBytes), jobs: cost.jobs.map(job), bytes: cost.memoryBytes });
    else {
      others.count += 1;
      others.bytes += cost.memoryBytes;
      others.jobs.push(...cost.jobs);
    }
  }
  return {
    memory: { totalGb: gb(memory.totalBytes), availableGb: gb(memory.availableBytes), state: memory.state },
    threads: named.sort((a, b) => b.bytes - a.bytes).map(({ bytes: _bytes, ...thread }) => thread),
    otherThreads: others.count ? { count: others.count, memoryGb: gb(others.bytes), jobs: others.jobs.sort((a, b) => b.memoryBytes - a.memoryBytes).map(job) } : null,
  };
}

/**
 * The computer's load as an agent is told it. Asked with the command it is about to start, it answers when there is
 * room for it. A task no thread owns asks under its run, as its agent is counted.
 */
export function createMachineLoadHost({
  db,
  runService,
  threadService,
  assertRunAvailable,
  projectFor,
  system = nodeSystem,
  cores = availableParallelism(),
  clock,
}: Dependencies): Pick<McpHost, "machineLoad"> {
  const now = () => readMachineLoad(runService.threadProcesses(), system);
  const room = new JobRoom(now, rememberedJobSizes(db), clock);
  return {
    machineLoad: async (runId, command, left) => {
      assertRunAvailable(runId);
      const source = threadService.sourceThreadFor(runId);
      const projectId = source?.projectId ?? projectFor(runId);
      if (!command || !projectId) return told(db, runId, source, await now(), cores);
      // The call is given up when its connection closes, or when its agent stops working under it, as one stopped by its person does.
      const waits = () => !left?.aborted && runService.atWork(runId);
      const { start, waitedMs, reading } = await room.ask({ id: source?.id ?? runId, projectId }, command, waits);
      return { start, waited: runningFor(Math.round(waitedMs / 1000)), ...told(db, runId, source, reading, cores) };
    },
  };
}
