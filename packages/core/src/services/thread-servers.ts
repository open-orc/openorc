import { realpath } from "node:fs/promises";
import path from "node:path";
import { projects, threadFolders, type Db } from "@openorc/db";
import type { LocalServer, ThreadServer } from "@openorc/protocol";
import { nodeSystem, terminate, type DeviceSystem } from "../devices/system.js";

/** What a person calls a server, by the program that runs it. A storybook runs on vite, so it is asked first. */
const KNOWN: [name: string, programs: string[]][] = [
  ["Storybook", ["storybook"]],
  ["Next.js", ["next", "next-server"]],
  ["Vite", ["vite"]],
  ["Astro", ["astro"]],
  ["Nuxt", ["nuxt", "nuxi"]],
  ["Remix", ["remix"]],
  ["Expo", ["expo", "metro"]],
  ["Vitest", ["vitest"]],
  ["webpack", ["webpack", "webpack-dev-server"]],
  ["Wrangler", ["wrangler"]],
  ["Rails", ["rails", "puma"]],
];
/** Programs that run someone else's script, which names the server better than they do. */
const RUNTIMES = new Set(["node", "bun", "deno", "tsx", "python", "python3", "ruby", "php"]);
/** Flags of a runtime whose next word is a module it loads first, not the script it runs. */
const PRELOADS = new Set(["--require", "-r", "--import", "--loader", "--experimental-loader"]);
const program = (word: string) => path.basename(word).replace(/\.[cm]?[jt]s$/, "");

/** A server's name from its command line: the framework when one runs it, else its script, else the program itself. */
export function serverName(command: string): string {
  const words = command.split(/\s+/).filter(Boolean);
  const programs = new Set(words.map(program));
  const known = KNOWN.find(([, names]) => names.some((name) => programs.has(name) || command.includes(`node_modules/${name}/`)));
  if (known) return known[0];
  const [first = "", ...rest] = words;
  const script = RUNTIMES.has(path.basename(first)) ? rest.find((word, index) => !word.startsWith("-") && !PRELOADS.has(rest[index - 1] ?? "")) : undefined;
  if (!script) return path.basename(first);
  // A package's own program reads as its name; a script of the project's keeps its file name.
  return script.includes("node_modules/") ? program(script) : path.basename(script);
}

/** `[[dd-]hh:]mm:ss`, as ps says how long a process has run, in seconds. */
function elapsedSeconds(etime: string): number {
  const [clock = "", days] = etime.split("-").reverse();
  const [seconds = 0, minutes = 0, hours = 0] = clock.split(":").reverse().map(Number);
  return Number(days ?? 0) * 86_400 + hours * 3600 + minutes * 60 + seconds;
}

/** lsof's field output, a `p` line for each process and an `n` line for each of its files: every value `read` finds, by process. */
function byProcess<T>(printed: string, read: (name: string) => T | null): Map<number, T[]> {
  const found = new Map<number, T[]>();
  let pid = 0;
  for (const line of printed.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    const value = line.startsWith("n") ? read(line.slice(1)) : null;
    if (value !== null && pid) found.set(pid, [...(found.get(pid) ?? []), value]);
  }
  return found;
}

const OWN = new Set([process.pid, process.ppid]);
const inside = (root: string, folder: string) => folder === root || folder.startsWith(root + path.sep);
/** The folder as lsof names it, symlinks resolved; one that is gone keeps its path. */
const real = (folder: string) => realpath(folder).catch(() => folder);

/** A folder servers are listed for: a project's own, or the worktree of the thread `threadId` names. */
export interface ServerFolder {
  path: string;
  projectId: string;
  threadId: string | null;
}

/**
 * Every folder the projects' servers are listed for: each listed project's own, then each worktree a thread of one
 * works in. A project with no folder on this computer has none, and neither has Workspace, which is no project.
 */
export function serverFolders(db: Db): ServerFolder[] {
  const roots = projects
    .list(db)
    .filter((project) => project.rootPath)
    .map((project): ServerFolder => ({ path: project.rootPath, projectId: project.id, threadId: null }));
  const listed = new Set(roots.map((root) => root.projectId));
  return [...roots, ...threadFolders(db).filter((folder) => listed.has(folder.projectId))];
}

/** A listening server as one read of the computer finds it: the folder it runs in, and its share of a core as ps reports it. */
interface Listening {
  server: ThreadServer;
  cwd: string;
  cpuPercent: number;
}

/**
 * What listens on a port from inside a folder: dev servers an agent or the person started there. Read with lsof and
 * ps, so a computer without them, as Windows is, lists nothing.
 */
export class ThreadServers {
  constructor(private readonly system: DeviceSystem = nodeSystem) {}

  /** What listens from inside one folder, by port. */
  async list(folder: string): Promise<ThreadServer[]> {
    const [listening, root] = await Promise.all([this.listening(), real(folder)]);
    const servers = listening.filter(({ cwd }) => inside(root, cwd)).map(({ server }) => server);
    return servers.sort((left, right) => left.port - right.port);
  }

  /**
   * What listens from inside any of the folders, the busiest first, then by port. Each is listed under the longest
   * folder that holds it, so one in a worktree inside its project's folder names the worktree's thread. Of two folders
   * at one path, the first holds it.
   */
  async listAcross(folders: ServerFolder[]): Promise<LocalServer[]> {
    if (folders.length === 0) return [];
    const [listening, known] = await Promise.all([this.listening(), Promise.all(folders.map(async (folder) => ({ ...folder, path: await real(folder.path) })))]);
    const servers: LocalServer[] = [];
    for (const { server, cwd, cpuPercent } of listening) {
      const [nearest] = known.filter((folder) => inside(folder.path, cwd)).sort((left, right) => right.path.length - left.path.length);
      if (nearest) servers.push({ ...server, cpuPercent, projectId: nearest.projectId, threadId: nearest.threadId });
    }
    return servers.sort((left, right) => right.cpuPercent - left.cpuPercent || left.port - right.port);
  }

  /** Stops a server the folder's list names, and nothing else. */
  async stop(folder: string, pid: number): Promise<void> {
    await this.stopListed(await this.list(folder), pid);
  }

  /** Stops a server the folders' list names, and nothing else. */
  async stopAcross(folders: ServerFolder[], pid: number): Promise<void> {
    await this.stopListed(await this.listAcross(folders), pid);
  }

  private async stopListed(listed: ThreadServer[], pid: number): Promise<void> {
    if (!listed.some((server) => server.pid === pid)) throw new Error("That server is no longer running.");
    await terminate(this.system, pid);
  }

  /** Every server listening on this computer, once per port, in one read of lsof and ps that every list shares. */
  private async listening(): Promise<Listening[]> {
    const open = await this.system.run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"], { timeoutMs: 5000 });
    const ports = byProcess(open.stdout, (name) => Number(name.slice(name.lastIndexOf(":") + 1)) || null);
    if (ports.size === 0) return [];
    const pids = [...ports.keys()].join(",");
    const [folders, processes] = await Promise.all([
      this.system.run("lsof", ["-a", "-d", "cwd", "-Fn", "-p", pids], { timeoutMs: 5000 }),
      this.system.run("ps", ["-o", "pid=,ppid=,%cpu=,rss=,etime=,command=", "-p", pids], { timeoutMs: 5000 }),
    ]);
    const cwds = byProcess(folders.stdout, (name) => name);
    const listening: Listening[] = [];
    for (const line of processes.stdout.split("\n")) {
      const match = /^\s*(\d+)\s+(\d+)\s+([\d.,]+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      if (!match) continue;
      const [pid, parent, rss] = [Number(match[1]), Number(match[2]), Number(match[4])];
      const [cwd] = cwds.get(pid) ?? [];
      // This app and the agents it started answer on ports of their own; they are not what a folder serves.
      if (!cwd || OWN.has(pid) || parent === process.pid) continue;
      const command = match[6]!.trim();
      const facts = { pid, name: serverName(command), command, startedAt: this.system.now() - elapsedSeconds(match[5]!) * 1000, memoryBytes: rss * 1024 };
      // ps writes the share with a comma where the computer's language does.
      const cpuPercent = Number(match[3]!.replace(",", "."));
      for (const port of new Set(ports.get(pid))) listening.push({ server: { ...facts, port }, cwd, cpuPercent });
    }
    return listening;
  }
}
