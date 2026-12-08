import type { Db } from "./database.js";
import { VISIBLE } from "./thread-visible.js";

/** A worktree and the thread that works in it. */
export interface ThreadFolder {
  path: string;
  projectId: string;
  threadId: string;
}

/**
 * Every worktree a thread works in, each once. Forks and threads started in a worktree share it, so it is listed under
 * the thread made first among those still open, else among the archived. An agent's helpers work in their parent's
 * folder and never name one.
 */
export function threadFolders(db: Db): ThreadFolder[] {
  const rows = db
    .stmt(
      `SELECT worktree_path AS path, project_id AS projectId, id AS threadId FROM threads
       WHERE ${VISIBLE} AND worktree_path IS NOT NULL AND COALESCE(parent_relation, '') != 'subagent'
       ORDER BY archived_at IS NOT NULL, created_at, id`,
    )
    .all() as unknown as ThreadFolder[];
  const byPath = new Map<string, ThreadFolder>();
  for (const row of rows) if (!byPath.has(row.path)) byPath.set(row.path, row);
  return [...byPath.values()];
}
