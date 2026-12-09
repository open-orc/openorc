import type { DeviceSystem } from "./system.js";

/** A process as ps tells it: what started it, its share of a core and its memory now, how long it has run, and its command line. */
export interface RunningProcess {
  parent: number;
  /** Share of one core, as ps reports it: 0 to 100 and above on several cores. */
  cpuPercent: number;
  memoryBytes: number;
  /** How long it has run, as ps writes it: `[[dd-]hh:]mm:ss`. */
  elapsed: string;
  command: string;
}

/** Whether this computer's processes can be read at all: Windows has no ps. */
export const readsProcesses = (system: Pick<DeviceSystem, "platform">): boolean => system.platform !== "win32";

/**
 * The locale ps is asked to print in, one that every such computer has. In UTF-8 a letter outside ASCII in a command
 * line comes as it was written. The app's own locale will not do: opened from the Finder it has none, and ps then
 * prints `ö` as `M-CM-6`.
 */
const printsIn = (system: Pick<DeviceSystem, "platform">): string => (system.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8");

/**
 * Every process on this computer, by pid, in one read of ps. None where they cannot be read, as on Windows. A read
 * that fails where they can throws: an empty answer would pass for a computer at rest.
 */
export async function runningProcesses(system: DeviceSystem): Promise<Map<number, RunningProcess>> {
  const running = new Map<number, RunningProcess>();
  if (!readsProcesses(system)) return running;
  const printed = await system.run("ps", ["-axo", "pid=,ppid=,%cpu=,rss=,etime=,command="], { env: { ...process.env, LC_ALL: printsIn(system) }, timeoutMs: 5000 });
  if (printed.code !== 0 || printed.timedOut) throw new Error("This computer's processes could not be read.");
  for (const line of printed.stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!match) continue;
    // ps writes the share with a comma where the computer's language does.
    running.set(Number(match[1]), { parent: Number(match[2]), cpuPercent: Number(match[3]!.replace(",", ".")), memoryBytes: Number(match[4]) * 1024, elapsed: match[5]!, command: match[6]!.trim() });
  }
  return running;
}

/** `[[dd-]hh:]mm:ss`, as ps says how long a process has run, in seconds. */
export function elapsedSeconds(etime: string): number {
  const [clock = "", days] = etime.split("-").reverse();
  const [seconds = 0, minutes = 0, hours = 0] = clock.split(":").reverse().map(Number);
  return Number(days ?? 0) * 86_400 + hours * 3600 + minutes * 60 + seconds;
}

/** What a process costs the computer now: its share of a core, and its memory. */
export interface ProcessCost {
  cpuPercent: number;
  memoryBytes: number;
}

/**
 * What each of `roots` costs: its own share and memory with those of every process it started, as a dev server or an
 * agent does its work in. A process under two roots counts toward the nearer one, so no cost is told twice. A root
 * that no longer runs has no cost.
 */
export function costsUnder(running: Map<number, RunningProcess>, roots: Set<number>): Map<number, ProcessCost> {
  const costs = new Map<number, ProcessCost>();
  for (const [pid, { cpuPercent, memoryBytes }] of running) {
    const root = rootOver(pid, running, roots);
    if (root === null) continue;
    const cost = costs.get(root) ?? { cpuPercent: 0, memoryBytes: 0 };
    costs.set(root, { cpuPercent: cost.cpuPercent + cpuPercent, memoryBytes: cost.memoryBytes + memoryBytes });
  }
  return costs;
}

/**
 * A share of one core, as ps tells it, as a share of the computer's whole processor. Shares of single cores add up to
 * a share of them all; ps averages each over a moment of its own, so the sum is held to the whole.
 */
export function shareOfProcessor(ofOneCore: number, cores: number): number {
  return Math.min(100, ofOneCore / cores);
}

/** Every process `pid` started, and every one those started. */
export function startedBy(running: Map<number, RunningProcess>, pid: number): number[] {
  const root = new Set([pid]);
  return [...running.keys()].filter((each) => each !== pid && rootOver(each, running, root) === pid);
}

/** The root a process runs under: itself when it is one, else the nearest that started it. Null under none. */
export function rootOver(pid: number, running: Map<number, RunningProcess>, roots: Set<number>): number | null {
  let at = pid;
  // No line of processes is longer than their count, so one that loops, as the kernel's does, ends.
  for (let steps = 0; steps < running.size; steps++) {
    if (roots.has(at)) return at;
    const parent = running.get(at)?.parent;
    if (parent === undefined) return null;
    at = parent;
  }
  return null;
}
