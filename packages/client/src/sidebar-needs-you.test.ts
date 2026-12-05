import type { ThreadSummary } from "@openorc/protocol";
import { describe, expect, it } from "vitest";
import { sidebarDayList } from "./sidebar-days.js";
import { projectGroups } from "./sidebar-groups.js";
import { listLayout, quietRoot, rootStatuses } from "./sidebar-list.js";
import { familiesToRead, type NeedsYouFamilies } from "./sidebar-needs-you.js";
import { sidebarThreadPage } from "./sidebar-thread-groups.js";
import { threadTreeRows } from "./thread-tree.js";

const now = new Date(2026, 10, 6, 20, 0).getTime();
const at = (day: number, hour = 12) => new Date(2026, 10, day, hour).getTime();

function thread(id: string, createdAt: number, values: Partial<ThreadSummary> = {}): ThreadSummary {
  return {
    id,
    projectId: "keeps",
    createdAt,
    lastActivityAt: createdAt,
    archivedAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    activity: "idle",
    unread: false,
    session: { status: "idle", message: null },
    ...values,
  } as ThreadSummary;
}

const ids = (rows: readonly ThreadSummary[]) => rows.map((row) => row.id);
const page = (fetched: ThreadSummary[], { limit = 50, filter = "active" as "active" | "archived", order = "activity" as "activity" | "created" } = {}) =>
  sidebarThreadPage({ projectId: "workspace", fetched, selected: null, filter, limit, now, order });
const sub = (id: string, parent: string, createdAt: number, values: Partial<ThreadSummary> = {}) => thread(id, createdAt, { parentThreadId: parent, parentRelation: "started", ...values });

/**
 * The list in the dump: the project keeps its quiet threads and lists them by when they started. Its old quiet parent
 * comes only through the project's own read, which held back the unread sub thread past its five newest; the list's
 * pages are another project's newer work.
 */
function dump() {
  const quiet = [5, 4, 3, 2, 1].map((day) => thread(`q${day}`, at(day)));
  const parent = thread("ledger", at(-12), { lastActivityAt: at(-9), hiddenChildren: 6 });
  const read = [1, 2, 3, 4, 5].map((n) => sub(`ledger · ${n + 3}`, "ledger", at(-10, n)));
  const own = page([...quiet, parent, ...read], { order: "created" });
  const listed = page([thread("elsewhere", at(6), { projectId: "other" })], { limit: 1 });
  const unread = sub("ledger · 3", "ledger", at(-11), { lastActivityAt: at(-9), unread: true });
  // The read of what needs the person returns that sub thread alone, so it stands there as a root of its own.
  const needsYou = page([unread]);
  return { own, listed, needsYou, projectPages: [{ projectIds: ["keeps"], order: "created" as const, page: own }] };
}

describe("a sub thread that needs the person stays under its parent", () => {
  it("draws the unread sub thread of a quiet parent read only through its project's own read under that parent, and shows the parent past Show N more", () => {
    const { listed, needsYou, projectPages } = dump();
    expect(ids(needsYou.rest)).toEqual(["ledger · 3"]);
    const list = sidebarDayList({ pages: [listed], needsYou, pinnedOnly: false, activeId: null, now, autoResolves: (id) => id !== "keeps", projectPages });
    expect(ids(list.rest)).not.toContain("ledger · 3");
    expect(list.all.find((row) => row.id === "ledger · 3")?.parentThreadId).toBe("ledger");
    // The project's read counted it among the six it held back, so the parent's paging row now names five.
    expect(list.all.find((row) => row.id === "ledger")?.hiddenChildren).toBe(5);

    const projects = [{ id: "keeps", name: "keeps", prefs: { threadOrder: "created" as const, autoResolve: false } }];
    const [group] = projectGroups(projects, list.rest, list.all);
    expect(ids(group!.roots)).toEqual(["q5", "q4", "q3", "q2", "q1", "ledger"]);
    // Its unread sub thread marks neither the parent's row nor the project's count, but keeps the parent's row shown.
    expect(rootStatuses(group!.roots, list.all).get("ledger")).toBeNull();
    expect(group!.waiting).toBe(0);
    const layout = listLayout(null, { groups: [group!], quiet: quietRoot(list.all), now, held: false, own: [] });
    expect(layout.rows.get("keeps")).toEqual(["q5", "q4", "q3", "q2", "ledger"]);

    // The parent stays folded; opened, its unread sub thread keeps its row past the five its page shows.
    const ledger = group!.roots.at(-1)!;
    expect(threadTreeRows([ledger], list.all, [])).toMatchObject([{ thread: { id: "ledger" }, expanded: false }]);
    const rows = threadTreeRows([ledger], list.all, ["thread-open:ledger"]);
    expect(rows[0]).toMatchObject({ expanded: true, hiddenChildren: 5, visibleChildren: 6 });
    expect(rows.at(-1)).toMatchObject({ depth: 1, thread: { id: "ledger · 3" } });
  });

  it("goes under a parent the list's own pages hold even past the children that read returned", () => {
    const parent = thread("parent", at(6), { hiddenChildren: 1 });
    const listed = page([parent, sub("newer", "parent", at(6, 13))]);
    const needsYou = page([sub("older", "parent", at(6, 9), { unread: true })]);
    const list = sidebarDayList({ pages: [listed], needsYou, pinnedOnly: false, activeId: null, now });
    expect(ids(list.rest)).toEqual(["parent"]);
    expect(list.all.find((row) => row.id === "older")?.parentThreadId).toBe("parent");
    expect(list.all.find((row) => row.id === "parent")?.hiddenChildren).toBe(0);
    expect(rootStatuses(list.rest, list.all).get("parent")).toBeNull();
    expect(list.rest.filter(quietRoot(list.all))).toEqual([]);
  });

  it("reads the family of a sub thread whose parent no read holds, and waits for it rather than draw the sub thread alone", () => {
    const listed = page([thread("today", at(6))]);
    const needsYou = page([sub("child", "far", at(-3), { unread: true }), thread("own", at(-4), { unread: true })]);
    const reads = [listed];
    expect(familiesToRead(needsYou, reads)).toEqual(["child"]);
    const list = (families?: NeedsYouFamilies) => sidebarDayList({ pages: reads, needsYou, families, pinnedOnly: false, activeId: null, now, autoResolves: () => false });
    // Its family is on its way: the sub thread waits, the thread of its own shows.
    expect(ids(list(new Map()).rest)).toEqual(["today", "own"]);
    expect(ids(list(new Map()).all)).not.toContain("child");
    const family = page([thread("far", at(-5), { hiddenChildren: 0 }), sub("child", "far", at(-3), { unread: true })]);
    const read = list(new Map([["child", family]]));
    expect(ids(read.rest)).toEqual(["today", "far", "own"]);
    expect(read.all.find((row) => row.id === "child")?.parentThreadId).toBe("far");
    // A failed read, or none asked for, leaves it a thread of its own rather than lose it.
    expect(ids(list(new Map([["child", null]])).rest)).toEqual(["today", "child", "own"]);
    expect(ids(list().rest)).toEqual(["today", "child", "own"]);
    // Once a read holds the parent there is nothing more to read.
    expect(familiesToRead(needsYou, [listed, family])).toEqual([]);
  });

  it("draws the sub thread of a pinned parent under it in Pinned, from the reads the host gives, never as a row of its project", () => {
    const parent = thread("billing", at(-3), { pinnedAt: at(-2) });
    const child = sub("billing · 7", "billing", at(-1), { unread: true });
    // The read of pins holds the pinned thread alone; the list's pages hold it with the sub thread; the read of what
    // needs the person holds the sub thread alone.
    const pins = page([parent]);
    const needsYou = page([child]);
    // The parent stays folded until the person opens it.
    const shown = (list: ReturnType<typeof sidebarDayList>) => ({
      pinned: threadTreeRows(list.pinned, list.all, ["thread-open:billing"]).map((row) => `${row.depth}:${row.thread.id}`),
      rest: ids(list.rest),
    });
    const paged = sidebarDayList({ pages: [page([parent, child, thread("other", at(6))])], pins, needsYou, pinnedOnly: false, activeId: null, now, autoResolves: () => false });
    expect(threadTreeRows(paged.pinned, paged.all, [])).toMatchObject([{ thread: { id: "billing" }, hasChildren: true, expanded: false }]);
    expect(shown(paged)).toEqual({ pinned: ["0:billing", "1:billing · 7"], rest: ["other"] });
    // Past the list's pages, the pins read alone holds the parent, so no family is read for it.
    expect(familiesToRead(needsYou, [pins])).toEqual([]);
    const past = sidebarDayList({ pages: [page([thread("other", at(6))])], pins, needsYou, families: new Map(), pinnedOnly: false, activeId: null, now, autoResolves: () => false });
    expect(shown(past)).toEqual({ pinned: ["0:billing", "1:billing · 7"], rest: ["other"] });
    // A snoozed parent keeps it apart, so its call is not folded away in Snoozed.
    const snoozedParent = { ...parent, pinnedAt: null, snoozedUntil: now + 1 };
    const snoozed = sidebarDayList({ pages: [page([snoozedParent, child])], needsYou, pinnedOnly: false, activeId: null, now, autoResolves: () => false });
    expect(ids(snoozed.rest)).toEqual(["billing · 7"]);
  });

  it("leaves a sub thread whose parent is resolved standing apart, and reads no family for it", () => {
    const resolved = page([thread("done", at(-5), { archivedAt: at(-4) })], { filter: "archived" });
    const needsYou = page([sub("child", "done", at(-3), { unread: true })]);
    expect(familiesToRead(needsYou, [resolved])).toEqual([]);
    const list = sidebarDayList({ pages: [], needsYou, resolved, families: new Map(), pinnedOnly: false, activeId: null, now, autoResolves: () => false });
    expect(ids(list.rest)).toEqual(["child"]);
    expect(list.all.find((row) => row.id === "child")?.parentThreadId).toBeNull();
    // Its family read, when one came back, brings no open parent, so it stands apart all the same.
    const family = page([thread("done", at(-5), { archivedAt: at(-4) }), sub("child", "done", at(-3), { unread: true })]);
    expect(ids(sidebarDayList({ pages: [], needsYou, families: new Map([["child", family]]), pinnedOnly: false, activeId: null, now, autoResolves: () => false }).rest)).toEqual(["child"]);
  });

  it("does not count a sub thread twice when a read other than its parent's brings it, nor one its parent's read brought", () => {
    const parent = thread("parent", at(-5), { hiddenChildren: 3 });
    const listed = page([parent]);
    const needsYou = page([sub("asks", "parent", at(-4), { activity: "waiting" }), sub("unread", "parent", at(-4, 9), { unread: true })]);
    const list = sidebarDayList({ pages: [listed], needsYou, pinnedOnly: false, activeId: null, now, autoResolves: () => false });
    expect(list.all.find((row) => row.id === "parent")?.hiddenChildren).toBe(1);
    expect(threadTreeRows(list.rest, list.all, [])[0]).toMatchObject({ hiddenChildren: 1, visibleChildren: 2 });
    // A family read brings the parent with the children it counted; those it held back stay counted.
    const family = page([thread("parent", at(-5), { hiddenChildren: 4 }), sub("asks", "parent", at(-4), { activity: "waiting" })]);
    const alone = page([sub("asks", "parent", at(-4), { activity: "waiting" })]);
    const read = sidebarDayList({ pages: [], needsYou: alone, families: new Map([["asks", family]]), pinnedOnly: false, activeId: null, now, autoResolves: () => false });
    expect(ids(read.rest)).toEqual(["parent"]);
    expect(read.all.find((row) => row.id === "parent")?.hiddenChildren).toBe(4);
  });
});
