import { z } from "zod";
import type { ThreadServer } from "./thread-overview.js";

/** A server listening on a port from inside one of the projects' folders, with what it costs the computer now. */
export interface LocalServer extends ThreadServer {
  /** Share of one core it is using now, as ps reports it: 0 to 100 and above on several cores. */
  cpuPercent: number;
  projectId: string;
  /** The thread whose own folder (its worktree) it runs in; null when it runs in the project's folder. */
  threadId: string | null;
}

export const localServerRpcParams = {
  /** What listens on a port from inside the projects' folders on this computer, or one project's: the busiest first, then by port. */
  "servers.list": z.object({ projectId: z.string().optional() }).strict(),
  /** Stops a server the list of every project names, and nothing else. */
  "servers.stop": z.object({ pid: z.number().int().positive() }).strict(),
};

export interface LocalServerRpcResults {
  "servers.list": LocalServer[];
  "servers.stop": null;
}
