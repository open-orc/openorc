import { z } from "zod";
import type { ThreadServer } from "./thread-overview.js";

/** A server listening on a port from inside one of the projects' folders, with what it costs the computer now. */
export interface LocalServer extends ThreadServer {
  /** Share of the computer's whole processor, every core of it, that it and every process it started are using now: 0 to 100. */
  cpuPercent: number;
  projectId: string;
  /** The thread whose own folder (its worktree) it runs in; null when it runs in the project's folder. */
  threadId: string | null;
}

/** A command a thread's agent runs that weighs on the computer now, named by the program doing the work. */
export interface LocalJob {
  name: string;
  runningSeconds: number;
}

/** A thread whose agent runs on this computer, with what the agent and every command it runs cost now. */
export interface LocalThread {
  threadId: string;
  projectId: string;
  /** Share of the computer's whole processor, every core of it: 0 to 100. */
  cpuPercent: number;
  memoryBytes: number;
  /** Its heavy commands, the heaviest first. */
  jobs: LocalJob[];
}

/**
 * What the projects' servers and threads cost this computer now, from one read of it. A process counts once: toward
 * the server that started it when one did, else toward the thread whose agent runs it.
 */
export interface ComputerLoad {
  /** The busiest first, then by port. */
  servers: LocalServer[];
  /** The one holding the most memory first. */
  threads: LocalThread[];
}

export const computerLoadRpcParams = {
  /** What the servers and threads of every project on this computer cost it now, or one project's. */
  "computer.load": z.object({ projectId: z.string().optional() }).strict(),
  /** Stops a server the list of every project names, and nothing else. */
  "servers.stop": z.object({ pid: z.number().int().positive() }).strict(),
};

export interface ComputerLoadRpcResults {
  "computer.load": ComputerLoad;
  "servers.stop": null;
}
