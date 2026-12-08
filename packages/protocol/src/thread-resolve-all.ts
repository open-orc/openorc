import { z } from "zod";

export const resolveAllRpcParams = {
  /**
   * Which threads a project's Resolve all threads would take, and how many it would leave because they are working or
   * wait on the person. A project's group in the sidebar, by the project's id; No project's is the Workspace's.
   */
  "threads.resolveAllPreview": z.object({ projectId: z.string().min(1) }).strict(),
  /**
   * Resolves those of the previewed roots that still may go, each with the threads under it, as one Resolve takes them.
   * `ids` are the roots the person was shown would go, so what was counted is what goes.
   */
  "threads.resolveAll": z.object({ projectId: z.string().min(1), ids: z.array(z.string().min(1)) }).strict(),
};

/**
 * What resolving a project's threads at once would do. `ids` are the roots the group shows in its rows that would go
 * to Resolved, and `aged` those that would go that Resolved holds already by their age, which are put there for good
 * with them. `staying` counts the others, which stay because they are working or wait on the person. `cloud` counts the
 * threads of the project on OpenOrc Cloud that the group shows beside this Mac's: only this Mac's threads are resolved,
 * so they stay. The Mac's place router adds it while the person is signed in; this Mac's core knows none of them.
 */
export interface ResolveAllPreview {
  ids: string[];
  aged: string[];
  staying: number;
  cloud?: number;
}

/**
 * Every thread that went to Resolved, the threads that went with each root too, and the moment they share. `subagents`
 * are the helpers under them: never marked resolved themselves, they go with their conversation, so a window that
 * shows one leaves it too.
 */
export interface ResolveAllResult {
  resolved: string[];
  subagents: string[];
  archivedAt: number | null;
}

export interface ResolveAllRpcResults {
  "threads.resolveAllPreview": ResolveAllPreview;
  "threads.resolveAll": ResolveAllResult;
}
