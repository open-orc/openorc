import { isSubagentThread, type ThreadSummary } from "@openorc/protocol";
import type { ThreadPage } from "./sidebar-thread-groups.js";
import { threadWaitsOnYou } from "./thread-row.js";
import { sharesParentPart, threadChildren, threadPart, threadTreeMatches, threadTreeRoot } from "./thread-tree.js";

/**
 * A thread that needs you: unread, waiting on you, or with an agent on it. A folded day still shows these. A subagent
 * counts only while it works: its parent reads its result, so a finished one stays unread forever.
 */
export function threadNeedsYou(thread: ThreadSummary): boolean {
  if (thread.activity === "waiting") return threadWaitsOnYou(thread);
  return thread.activity !== "idle" || (thread.unread && !isSubagentThread(thread));
}

/**
 * The reads of the families of threads that need the person whose parent no other read holds, by the id each was read
 * by (`familiesToRead`): its page once read, null when the read failed. A thread whose family is not read yet waits
 * for it rather than stand alone for a moment.
 */
export type NeedsYouFamilies = ReadonlyMap<string, ThreadPage | null>;

/**
 * The parents no read holds of the sub threads a needs-you read stood as roots, among those that need the person, each
 * with the thread its family is read by: the first of its sub threads there.
 */
function parentsToRead(needsYou: ThreadPage, held: ReadonlySet<string>): Map<string, string> {
  const reading = new Map<string, string>();
  for (const root of needsYou.rest) {
    const parent = needsYou.parents?.get(root.id);
    if (!parent || held.has(parent) || held.has(root.id) || reading.has(parent)) continue;
    if (threadTreeMatches(root, needsYou.list, threadNeedsYou)) reading.set(parent, root.id);
  }
  return reading;
}

/**
 * The threads whose families the list reads by their id, so each comes with its parent: of the sub threads that need the
 * person, the first of each parent that none of `reads` holds. The list then draws them under that parent rather than
 * as threads of their own; one whose parent is resolved comes back a root, and stands apart.
 */
export function familiesToRead(needsYou: ThreadPage | undefined, reads: readonly (ThreadPage | undefined)[]): string[] {
  if (!needsYou) return [];
  const held = new Set(reads.flatMap((read) => read?.list ?? []).map((thread) => thread.id));
  return [...parentsToRead(needsYou, held).values()];
}

/** The tree in a family read that holds the thread it was read by: its root and everything under it. */
function familyTree(family: ThreadPage, id: string): ThreadSummary[] {
  const byId = new Map(family.list.map((thread) => [thread.id, thread]));
  const thread = byId.get(id);
  const root = thread && threadTreeRoot(thread, byId);
  if (!root) return [];
  const children = threadChildren(family.list);
  const rows: ThreadSummary[] = [];
  const seen = new Set<string>();
  const visit = (row: ThreadSummary) => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
    children.get(row.id)?.forEach(visit);
  };
  visit(root);
  return rows;
}

/** A thread no loaded read holds, and the read it came from: "needs", or the id a family was read by. */
type Fresh = { row: ThreadSummary; from: string };

/** The threads past the loaded reads: the needs-you read's, then each family read's over them. */
function freshRows(needsYou: ThreadPage, families: NeedsYouFamilies | undefined, reading: ReadonlyMap<string, string>, loaded: ReadonlyMap<string, ThreadSummary>) {
  const fresh = new Map<string, Fresh>();
  for (const row of needsYou.list) if (!loaded.has(row.id)) fresh.set(row.id, { row, from: "needs" });
  for (const id of reading.values()) {
    const family = families?.get(id);
    if (family) for (const row of familyTree(family, id)) if (!loaded.has(row.id)) fresh.set(row.id, { row, from: id });
  }
  return fresh;
}

/**
 * Whether the list draws a thread under this parent, as its own reads draw it: a subagent always; a started thread while
 * the parent is open and their parts let it, so a pinned parent holds it in Pinned.
 */
const joins = (child: ThreadSummary, parent: ThreadSummary, now: number) => isSubagentThread(child) || (!parent.archivedAt && sharesParentPart(child, parent, now));

/**
 * Each fresh thread as the list holds it: under the parent its read names, where a read holds that parent and the list
 * draws it there; else a root of its own. One whose parent's family read is still on its way (`waits`) is left out.
 */
function placed(fresh: ReadonlyMap<string, Fresh>, needsYou: ThreadPage, loaded: ReadonlyMap<string, ThreadSummary>, waits: (parent: string) => boolean, now: number) {
  return [...fresh.values()].flatMap(({ row, from }) => {
    const named = row.parentThreadId ?? (from === "needs" ? needsYou.parents?.get(row.id) : undefined);
    if (!named) return [row];
    const parent = loaded.get(named) ?? fresh.get(named)?.row;
    if (!parent) return waits(named) ? [] : [row];
    const home = joins(row, parent, now) ? named : null;
    return [home === row.parentThreadId ? row : { ...row, parentThreadId: home }];
  });
}

/**
 * How many children each parent gains from a read other than the one its own row came from. That read left them out of
 * its page and counted them among the ones it holds back, so the list takes them off that count.
 */
function gainedChildren(rows: readonly ThreadSummary[], fresh: ReadonlyMap<string, Fresh>, loaded: ReadonlyMap<string, ThreadSummary>) {
  const gained = new Map<string, { children: number; subagents: number }>();
  for (const row of rows) {
    const parent = row.parentThreadId;
    if (!parent || (!loaded.has(parent) && fresh.get(parent)?.from === fresh.get(row.id)?.from)) continue;
    const count = gained.get(parent) ?? { children: 0, subagents: 0 };
    count.children += 1;
    if (isSubagentThread(row)) count.subagents += 1;
    gained.set(parent, count);
  }
  return (thread: ThreadSummary): ThreadSummary => {
    const count = gained.get(thread.id);
    if (!count) return thread;
    const less = (hidden: number | undefined, by: number) => (hidden === undefined ? hidden : Math.max(0, hidden - by));
    return { ...thread, hiddenChildren: less(thread.hiddenChildren, count.children), hiddenSubagents: less(thread.hiddenSubagents, count.subagents) };
  };
}

/** The rows under each kept top, following each row's parent through `rows` up to a loaded thread or a root. */
function underKept(rows: readonly ThreadSummary[], kept: ReadonlySet<string>, loaded: ReadonlyMap<string, ThreadSummary>) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const top = (row: ThreadSummary) => {
    const seen = new Set<string>();
    let at: ThreadSummary | undefined = row;
    while (at && !kept.has(at.id) && at.parentThreadId && !loaded.has(at.parentThreadId) && !seen.has(at.id)) {
      seen.add(at.id);
      at = byId.get(at.parentThreadId);
    }
    return at;
  };
  return rows.filter((row) => {
    const reached = top(row);
    return Boolean(reached && kept.has(reached.id));
  });
}

/** What the needs-you read adds to the list, when it adds nothing. */
const NOTHING = { roots: [] as ThreadSummary[], rows: [] as ThreadSummary[], held: (thread: ThreadSummary) => thread };

/**
 * What the read of threads that need the person adds past the list's own reads (`loaded`), with the family read for each
 * sub thread whose parent none of them holds. A sub thread goes under its parent wherever a read holds that parent and
 * the list draws it there, so it never stands apart from an open parent; one whose parent is resolved (`resolved`
 * may hold it), or whose family read failed, stands as a root of its own. Only what needs the person counts, since an
 * older host answers with every thread. `held` takes the children a parent gains here off the count its read held back.
 */
export function needsYouBeyond({
  needsYou,
  families,
  loaded,
  resolved,
  now,
}: {
  needsYou: ThreadPage | undefined;
  families: NeedsYouFamilies | undefined;
  loaded: readonly ThreadSummary[];
  resolved: readonly ThreadSummary[];
  now: number;
}): { roots: ThreadSummary[]; rows: ThreadSummary[]; held: (thread: ThreadSummary) => ThreadSummary } {
  if (!needsYou) return NOTHING;
  const byId = new Map(loaded.map((thread) => [thread.id, thread]));
  const reading = parentsToRead(needsYou, new Set([...byId.keys(), ...resolved.map((thread) => thread.id)]));
  const fresh = freshRows(needsYou, families, reading, byId);
  const waits = (parent: string) => Boolean(families && !families.has(reading.get(parent) ?? ""));
  const rows = placed(fresh, needsYou, byId, (parent) => reading.has(parent) && waits(parent), now);
  // A row that hangs from a loaded thread, or stands as a root among the rest (pins and snoozed threads have reads of
  // their own), comes in when its own tree needs the person.
  const top = (row: ThreadSummary) => (row.parentThreadId ? byId.has(row.parentThreadId) : threadPart(row, now) === "rest");
  const tops = rows.filter((row) => top(row) && threadTreeMatches(row, rows, threadNeedsYou));
  const kept = underKept(rows, new Set(tops.map((row) => row.id)), byId);
  return { roots: tops.filter((row) => !row.parentThreadId), rows: kept, held: gainedChildren(kept, fresh, byId) };
}
