import type { Db } from "./database.js";
import { VISIBLE } from "./thread-visible.js";

/**
 * The threads a resolve of thread ?1 at ?2 takes: the thread and the open threads started under it. Subagents are
 * walked through but left unmarked; a pinned or snoozed thread stays out with everything under it.
 */
const RESOLVING = `WITH RECURSIVE family(id) AS (
      SELECT ?1 UNION SELECT t.id FROM threads t INDEXED BY threads_parent JOIN family f ON t.parent_thread_id = f.id
        WHERE t.parent_thread_id IS NOT NULL AND t.pinned_at IS NULL AND (t.snoozed_until IS NULL OR t.snoozed_until <= ?2)
    )`;
const RESOLVED_WITH = "id IN (SELECT id FROM family) AND archived_at IS NULL AND (id = ?1 OR COALESCE(parent_relation, '') != 'subagent')";

/**
 * Resolves a thread with the open threads started under it, all at `at`, so a reopen knows which went with it. Returns
 * every thread it put in Resolved, none when the thread was there already.
 */
export function resolveThread(db: Db, id: string, at: number): string[] {
  const rows = db.stmt(`${RESOLVING} UPDATE threads SET archived_at = ?2, updated_at = ?2 WHERE ${RESOLVED_WITH} RETURNING id`).all(id, at) as unknown as { id: string }[];
  return rows.map((row) => row.id);
}

/** The threads a resolve of `id` at `at` would put in Resolved, by the same rule, without resolving them. */
export function resolvingWith(db: Db, id: string, at: number): string[] {
  return (db.stmt(`${RESOLVING} SELECT id FROM threads WHERE ${RESOLVED_WITH}`).all(id, at) as unknown as { id: string }[]).map((row) => row.id);
}

/**
 * The helpers under `ids`, and theirs, at any depth. A resolve leaves them unmarked, as they go with their conversation,
 * so this names them for a window that shows one.
 */
export function subagentsUnder(db: Db, ids: readonly string[]): string[] {
  const rows = db
    .stmt(
      `WITH RECURSIVE helpers(id) AS (
        SELECT id FROM threads WHERE parent_relation = 'subagent' AND parent_thread_id IN (SELECT value FROM json_each(?1))
        UNION SELECT t.id FROM threads t INDEXED BY threads_parent JOIN helpers h ON t.parent_thread_id = h.id
          WHERE t.parent_thread_id IS NOT NULL AND t.parent_relation = 'subagent'
      ) SELECT id FROM helpers`,
    )
    .all(JSON.stringify(ids)) as unknown as { id: string }[];
  return rows.map((row) => row.id);
}

/**
 * The threads a project's group in the sidebar lists in its own rows, past "Show N more" too: each open conversation
 * that stands there on its own, as the list draws it, newest work first. Pinned and Snoozed hold theirs apart, and the
 * Orclings list holds an Orcling's own chat and a group chat, so those are left out. Pinned holds a thread started under
 * a pinned one too, drawn under it there. One started under a snoozed thread, an Orcling's chat or a thread resolved
 * before it stands on its own in the rows, so it is one of them; a helper's place is its conversation's.
 */
export function listedRoots(db: Db, projectId: string, at: number): string[] {
  const rows = db
    .stmt(
      `WITH RECURSIVE
      listed AS (
        SELECT id, parent_thread_id, last_activity_at FROM threads WHERE ${VISIBLE} AND project_id = ?1 AND archived_at IS NULL
          AND COALESCE(parent_relation, '') != 'subagent' AND pinned_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= ?2)
          AND NOT EXISTS (SELECT 1 FROM orclings WHERE orclings.thread_id = threads.id)
          AND NOT EXISTS (SELECT 1 FROM orcling_groups WHERE orcling_groups.thread_id = threads.id)
      ),
      pinned AS (
        SELECT id FROM threads WHERE ${VISIBLE} AND archived_at IS NULL AND pinned_at IS NOT NULL AND (snoozed_until IS NULL OR snoozed_until <= ?2)
          AND COALESCE(parent_relation, '') != 'subagent'
          AND NOT EXISTS (SELECT 1 FROM orclings WHERE orclings.thread_id = threads.id)
          AND NOT EXISTS (SELECT 1 FROM orcling_groups WHERE orcling_groups.thread_id = threads.id)
      ),
      above(child, id) AS (
        SELECT id, parent_thread_id FROM listed WHERE parent_thread_id IS NOT NULL
        UNION ALL SELECT a.child, t.parent_thread_id FROM above a JOIN threads t ON t.id = a.id
          WHERE t.parent_relation = 'subagent' AND t.parent_thread_id IS NOT NULL
      )
      SELECT id FROM listed WHERE id NOT IN (SELECT a.child FROM above a WHERE a.id IN (SELECT id FROM listed UNION ALL SELECT id FROM pinned))
        ORDER BY last_activity_at DESC, id DESC`,
    )
    .all(projectId, at) as unknown as { id: string }[];
  return rows.map((row) => row.id);
}

/**
 * Brings a thread back from Resolved with the threads under it that were resolved along with it. That counts as
 * activity, so a thread resolved by its age comes back too; a read thread stays read. Returns the threads under it that
 * came back, whose queued messages may have waited for it.
 */
export function reopenThread(db: Db, id: string): string[] {
  const at = Date.now();
  return db.transaction(() => {
    // The threads under it first: their walk matches the root's archived_at, which the root's update clears.
    const under = db
      .stmt(
        `WITH RECURSIVE family(id) AS (
          SELECT id FROM threads WHERE id = ?1 AND archived_at IS NOT NULL
          UNION SELECT t.id FROM threads t INDEXED BY threads_parent JOIN family f ON t.parent_thread_id = f.id
            WHERE t.parent_thread_id IS NOT NULL AND (t.parent_relation = 'subagent' OR t.archived_at = (SELECT archived_at FROM threads WHERE id = ?1))
        )
        UPDATE threads SET archived_at = NULL, updated_at = ?2 WHERE id IN (SELECT id FROM family) AND id != ?1 AND COALESCE(parent_relation, '') != 'subagent' RETURNING id`,
      )
      .all(id, at) as unknown as { id: string }[];
    db.stmt("UPDATE threads SET archived_at = NULL, seen_at = CASE WHEN seen_at >= last_activity_at THEN ? ELSE seen_at END, last_activity_at = ?, updated_at = ? WHERE id = ?").run(at, at, at, id);
    return under.map((row) => row.id);
  });
}

/**
 * A root's tree as its list shows it, the root included: the open threads started under it and every helper, as `ids`,
 * and the latest work anywhere among them, as `latest`. A thread under it that was resolved on its own stands apart.
 */
export function threadTree(db: Db, rootId: string): { ids: string[]; latest: number } {
  const rows = db
    .stmt(
      `WITH RECURSIVE tree(id, last_activity_at) AS (
        SELECT id, last_activity_at FROM threads WHERE id = ?
        UNION SELECT t.id, t.last_activity_at FROM threads t INDEXED BY threads_parent JOIN tree ON t.parent_thread_id = tree.id
          WHERE t.parent_thread_id IS NOT NULL AND (t.parent_relation = 'subagent' OR t.archived_at IS NULL)
      ) SELECT id, last_activity_at FROM tree`,
    )
    .all(rootId) as unknown as { id: string; last_activity_at: number }[];
  return { ids: rows.map((row) => row.id), latest: rows.reduce((latest, row) => Math.max(latest, row.last_activity_at), 0) };
}
