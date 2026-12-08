import { audit, projects, threads, type Db } from "@openorc/db";
import { projectThreadPrefs, resolvedBefore, type ResolveAllPreview, type ResolveAllResult, type ThreadActivity } from "@openorc/protocol";

export interface ResolveAllDeps {
  db: Db;
  /** What a thread is doing right now, as its summary in the sidebar says it. */
  runs: { threadActivity(threadId: string): ThreadActivity };
  invalidate: (keys: string[]) => void;
}

/** The project's listed roots: those its rows show that would go, those Resolved holds by their age, and those that stay. */
interface Split {
  shown: string[];
  aged: string[];
  staying: string[];
}

/**
 * Resolve all threads, from a project's menu in the sidebar. The person is shown first which threads would go, then
 * exactly those go, by the rule a single Resolve keeps. The work is done here rather than over the rows a window holds,
 * so the threads past "Show N more" that it has not read go too.
 */
export class ThreadResolveAll {
  constructor(private readonly deps: ResolveAllDeps) {}

  /**
   * The roots the project's group lists that would go, and how many stay because they are working or wait on the
   * person. Those Resolved already holds by their age are named apart, so the count is of the rows the person sees.
   */
  preview(projectId: string): ResolveAllPreview {
    const { shown, aged, staying } = this.split(projectId, Date.now());
    return { ids: shown, aged, staying: staying.length };
  }

  /**
   * Resolves those of `ids` that may still go, all in one moment. One the person was not shown stays, and so does one
   * that started working or came to wait on them since, as does one pinned, snoozed or resolved meanwhile.
   */
  resolve(projectId: string, ids: readonly string[]): ResolveAllResult {
    const { db } = this.deps;
    const at = Date.now();
    const asked = new Set(ids);
    const { resolved, subagents } = db.transaction(() => {
      const went = new Set<string>();
      const { shown, aged } = this.split(projectId, at);
      for (const root of [...shown, ...aged].filter((id) => asked.has(id))) {
        const family = threads.resolve(db, root, at);
        // One that stands alone under a thread resolved before can go already with a root above it, and takes nothing more.
        if (!family.length) continue;
        family.forEach((id) => went.add(id));
        audit.record(db, { actor: "user", action: "thread.archive", resourceType: "thread", resourceId: root, metadata: { archived: true, allInProject: projectId } });
      }
      return { resolved: [...went], subagents: went.size ? threads.subagentsUnder(db, [...went]) : [] };
    });
    if (resolved.length) this.deps.invalidate(["threads", ...resolved.map((id) => `thread:${id}`)]);
    return { resolved, subagents, archivedAt: resolved.length ? at : null };
  }

  /**
   * The project's listed roots, split by whether they would go. A root stays while anything a resolve would take with
   * it is working or waits on the person, since its row says so and resolving it would take that work out of the list.
   * One that would go is aged when its whole tree has been quiet since before yesterday in a project that resolves quiet
   * threads, as the sidebar files it under Resolved already, by the same rule.
   */
  private split(projectId: string, at: number): Split {
    const { db, runs } = this.deps;
    const before = projectThreadPrefs(projects.get(db, projectId)?.settings).autoResolve ? resolvedBefore(at) : 0;
    const split: Split = { shown: [], aged: [], staying: [] };
    for (const root of threads.listedRoots(db, projectId, at)) {
      if (threads.resolvingWith(db, root, at).some((id) => runs.threadActivity(id) !== "idle")) split.staying.push(root);
      else (threads.tree(db, root).latest < before ? split.aged : split.shown).push(root);
    }
    return split;
  }
}
