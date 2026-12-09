import os from "node:os";
import { costsUnder, elapsedSeconds, readsProcesses, rootOver, runningProcesses, type RunningProcess } from "../devices/process-tree.js";
import { nodeSystem, type DeviceSystem } from "../devices/system.js";
import { serverName } from "./thread-servers.js";

/** How much room the computer has left, in its own system's words where it has them. */
export type MemoryState = "normal" | "tight" | "critical";

export interface ComputerMemory {
  totalBytes: number;
  /** What new work can still take. */
  availableBytes: number;
  state: MemoryState;
}

/** A command an agent started, counted with every process under it. */
export interface RunningCommand {
  /** The process the agent started it as. */
  pid: number;
  /** That process's command line: the shell an agent runs a command through, holding the command as it was written. */
  line: string;
  /** The program doing the work, such as eslint or Vitest. */
  name: string;
  memoryBytes: number;
  /** Share of one core: 0 to 100 and above on several cores. */
  cpuPercent: number;
  runningSeconds: number;
}

/** What a thread's agent holds now, with everything it started. */
export interface ThreadCost {
  memoryBytes: number;
  cpuPercent: number;
  /** Every command its agent started that still runs. */
  commands: RunningCommand[];
  /** Those worth another thread's wait, heaviest first. */
  jobs: RunningCommand[];
}

/** An agent's process on this computer, and the thread it works for. A task no thread owns is told by its run. */
export interface ThreadProcess {
  threadId: string;
  pid: number;
}

export interface MachineLoadReading {
  memory: ComputerMemory;
  /** By thread id: each thread whose agent runs on this computer now. Null where its processes cannot be read, or could not be this time. */
  threads: Map<string, ThreadCost> | null;
}

/** With less than this share of its memory left a computer is tight, and with less than the second nearly out. */
const TIGHT_SHARE = 0.15;
const CRITICAL_SHARE = 0.05;

/** A command under both of these is not worth a wait: a shell, a tool server, a watcher at rest. */
export const JOB_MEMORY_BYTES = 256 * 1024 * 1024;
/** Share of one core. Under it a command is at rest. */
export const JOB_CPU_PERCENT = 50;
const JOBS_TOLD = 6;

function byShare(availableBytes: number, totalBytes: number): MemoryState {
  if (availableBytes < totalBytes * CRITICAL_SHARE) return "critical";
  return availableBytes < totalBytes * TIGHT_SHARE ? "tight" : "normal";
}
/** macOS's own levels: 1 normal, 2 warning, 4 critical. */
function byLevel(level: number): MemoryState {
  if (level >= 4) return "critical";
  return level >= 2 ? "tight" : "normal";
}

/** What macOS can hand out without compressing what apps hold: its free pages and the ones it only keeps as a cache. */
const MAC_SPARE_PAGES = ["Pages free", "Pages speculative", "Pages purgeable", "File-backed pages"];

/**
 * macOS says how pressed it is itself. Its count of memory left is what it can hand out without compressing: the
 * share `kern.memorystatus_level` tells counts what apps hold too, and reads half free on a computer deep in swap.
 */
async function macMemory(system: DeviceSystem, totalBytes: number): Promise<ComputerMemory | null> {
  const [pressed, pages] = await Promise.all([system.run("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"], { timeoutMs: 3000 }), system.run("vm_stat", [], { timeoutMs: 3000 })]);
  const level = Number(pressed.stdout.trim() || NaN);
  const pageBytes = Number(/page size of (\d+) bytes/.exec(pages.stdout)?.[1]);
  const spare = MAC_SPARE_PAGES.reduce((sum, name) => sum + Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(pages.stdout)?.[1]), 0);
  if (pressed.code !== 0 || pages.code !== 0 || !Number.isFinite(level) || !Number.isFinite(spare * pageBytes)) return null;
  return { totalBytes, availableBytes: spare * pageBytes, state: byLevel(level) };
}

/** Linux counts what new work can take without swapping as MemAvailable. */
async function linuxMemory(system: DeviceSystem): Promise<ComputerMemory | null> {
  const read = await system.run("cat", ["/proc/meminfo"], { timeoutMs: 3000 });
  const bytes = (name: string) => {
    const found = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(read.stdout);
    return found ? Number(found[1]) * 1024 : null;
  };
  const totalBytes = bytes("MemTotal");
  const availableBytes = bytes("MemAvailable");
  return read.code === 0 && totalBytes && availableBytes !== null ? { totalBytes, availableBytes, state: byShare(availableBytes, totalBytes) } : null;
}

/**
 * The computer's memory now. Where its system has no better word, what Node counts free stands, which on Windows is
 * what new work can take.
 */
export async function computerMemory(system: DeviceSystem, node = { totalBytes: os.totalmem(), freeBytes: os.freemem() }): Promise<ComputerMemory> {
  const counted = { totalBytes: node.totalBytes, availableBytes: node.freeBytes, state: byShare(node.freeBytes, node.totalBytes) };
  if (system.platform === "darwin") return (await macMemory(system, node.totalBytes)) ?? counted;
  if (system.platform === "linux") return (await linuxMemory(system)) ?? counted;
  return counted;
}

/**
 * A folder above a package may hold a space, as the app's own worktrees do under Application Support. A command line
 * cut into words there names nothing, so the package's own path stands for the program whatever lies above it.
 */
const ABOVE_PACKAGES = /(?<=^|\s)\/.*?\/(?=node_modules\/)/;

/**
 * The commands each of `agents` started itself, by agent. A command counts with every process under it, and is named
 * by the heaviest program there, since the shell an agent runs it through says nothing.
 */
function startedCommands(running: Map<number, RunningProcess>, agents: Set<number>): Map<number, RunningCommand[]> {
  const started = new Set([...running].flatMap(([pid, process]) => (agents.has(process.parent) && !agents.has(pid) ? [pid] : [])));
  const costs = costsUnder(running, started);
  const heaviest = new Map<number, RunningProcess>();
  for (const [pid, process] of running) {
    const root = rootOver(pid, running, started);
    if (root !== null && process.memoryBytes > (heaviest.get(root)?.memoryBytes ?? -1)) heaviest.set(root, process);
  }
  const commands = new Map<number, RunningCommand[]>();
  for (const [pid, cost] of costs) {
    const { parent, elapsed, command: line } = running.get(pid)!;
    const name = serverName(heaviest.get(pid)!.command.replace(ABOVE_PACKAGES, ""));
    commands.set(parent, [...(commands.get(parent) ?? []), { pid, line, name, memoryBytes: cost.memoryBytes, cpuPercent: cost.cpuPercent, runningSeconds: elapsedSeconds(elapsed) }]);
  }
  return commands;
}

const worthAWait = (command: RunningCommand) => command.memoryBytes >= JOB_MEMORY_BYTES || command.cpuPercent >= JOB_CPU_PERCENT;

/**
 * What each thread costs: its agent's process with everything under it, and the commands it started, the heaviest
 * first. A process two threads share, as one server for several sessions is, counts once.
 */
export function threadCosts(running: Map<number, RunningProcess>, agents: readonly ThreadProcess[]): Map<string, ThreadCost> {
  const threadOf = new Map<number, string>();
  for (const { threadId, pid } of agents) if (running.has(pid) && !threadOf.has(pid)) threadOf.set(pid, threadId);
  const agentPids = new Set(threadOf.keys());
  const totals = costsUnder(running, agentPids);
  const started = startedCommands(running, agentPids);
  const costs = new Map<string, ThreadCost>();
  for (const [pid, threadId] of threadOf) {
    const total = totals.get(pid) ?? { memoryBytes: 0, cpuPercent: 0 };
    const cost = costs.get(threadId) ?? { memoryBytes: 0, cpuPercent: 0, commands: [], jobs: [] };
    costs.set(threadId, { ...cost, memoryBytes: cost.memoryBytes + total.memoryBytes, cpuPercent: cost.cpuPercent + total.cpuPercent, commands: [...cost.commands, ...(started.get(pid) ?? [])] });
  }
  for (const cost of costs.values()) {
    cost.commands.sort((a, b) => b.memoryBytes - a.memoryBytes);
    cost.jobs = cost.commands.filter(worthAWait).slice(0, JOBS_TOLD);
  }
  return costs;
}

/**
 * One read of the computer: its memory, and what each of `agents` holds with the commands it started. Where processes
 * cannot be read, or the read fails, no thread's cost is told: none at all would pass for a computer at rest.
 */
export async function readMachineLoad(agents: readonly ThreadProcess[], system: DeviceSystem = nodeSystem): Promise<MachineLoadReading> {
  const [memory, running] = await Promise.all([computerMemory(system), readsProcesses(system) ? runningProcesses(system).catch(() => null) : null]);
  return { memory, threads: running && threadCosts(running, agents) };
}
