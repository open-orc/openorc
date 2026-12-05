import type { ThreadListFilter } from "./repos.js";

export function threadListLimit({ limit, offset = 0 }: { limit?: number; offset?: number }): string {
  return limit ? ` LIMIT ${Math.floor(limit)} OFFSET ${Math.floor(offset)}` : "";
}

/**
 * Only fixed SQL fragments leave this decision; filter values never become SQL. A tree list orders its roots by their
 * tree's latest work in place of last_activity_at, and leaves created_at as it is.
 */
export function threadListOrder(kind: ThreadListFilter, orderBy?: "activity" | "created"): string {
  if (orderBy === "activity") return "last_activity_at DESC, id DESC";
  if (orderBy === "created") return "created_at DESC, id DESC";
  if (kind === "archived") return "archived_at DESC";
  if (kind === "done") return "done_at DESC";
  return "(pinned_at IS NOT NULL) DESC, last_activity_at DESC";
}
