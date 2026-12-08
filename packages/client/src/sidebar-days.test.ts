import { projectThreadPrefs, type ThreadSummary } from "@openorc/protocol";
import { describe, expect, it } from "vitest";
import {
  liveSidebarFold,
  projectDaySections,
  projectPageGrows,
  quietBeforeFor,
  RECENT_MS,
  resolvedBefore,
  resolvedRows,
  sidebarDayKey,
  sidebarDayList,
  sidebarDayOpen,
  sidebarDaySections,
  sidebarListGrows,
  sidebarPlace,
  threadResolved,
} from "./sidebar-days.js";
import { projectGroups } from "./sidebar-groups.js";
import { sidebarFoldKey, sidebarThreadPage, toggleSidebarFold } from "./sidebar-thread-groups.js";

const now = new Date(2026, 10, 6, 20, 0).getTime();
const at = (day: number, hour = 12) => new Date(2026, 10, day, hour).getTime();

function thread(id: string, lastActivityAt: number, values: Partial<ThreadSummary> = {}): ThreadSummary {
  return {
    id,
    projectId: "project",
    lastActivityAt,
    archivedAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    activity: "idle",
    unread: false,
    session: { status: "idle", message: null },
    ...values,
  } as ThreadSummary;
}

describe("sidebar days", () => {
  it("keeps the last three hours together on top, then today and yesterday by local calendar day, and resolves what is older", () => {
    expect(sidebarPlace(now - 1000, now)).toBe("recent");
    expect(sidebarPlace(now - RECENT_MS, now)).toBe("recent");
    expect(sidebarPlace(now - RECENT_MS - 1, now)).toBe("today");
    // Just past midnight, last night's work is recent, not yesterday's.
    expect(sidebarPlace(at(5, 23), at(6, 1))).toBe("recent");
    expect(sidebarPlace(at(6, 0), now)).toBe("today");
    expect(sidebarPlace(at(5, 23), now)).toBe("yesterday");
    expect(sidebarPlace(at(5, 0), now)).toBe("yesterday");
    expect(sidebarPlace(at(4, 23), now)).toBe("resolved");
    expect(sidebarPlace(at(-1, 23), now)).toBe("resolved");
  });

  it("opens recent and today at first, folds the rest, and saves only the reader's change", () => {
    expect((["recent", "today", "yesterday"] as const).map((day) => sidebarDayOpen([], day))).toEqual([true, true, false]);
    const saved = toggleSidebarFold(toggleSidebarFold([], sidebarDayKey("today")), sidebarDayKey("yesterday"));
    expect(sidebarDayOpen(saved, "today")).toBe(false);
    expect(sidebarDayOpen(saved, "yesterday")).toBe(true);
    expect(sidebarDayOpen(saved, "recent")).toBe(true);
  });

  it("files a parent by its family's latest work, keeps the given order, and leaves resolved ones out", () => {
    const parent = thread("parent", at(1));
    const child = thread("child", now - 1000, { parentThreadId: "parent", parentRelation: "subagent" });
    const sections = sidebarDaySections([thread("a", at(6)), parent, thread("b", at(5)), thread("quiet", at(4))], [parent, child], now);
    expect(sections.map((section) => [section.day, section.roots.map((root) => root.id)])).toEqual([
      ["recent", ["parent"]],
      ["today", ["a"]],
      ["yesterday", ["b"]],
    ]);
  });

  it("calls a thread resolved when put there, or quiet since before yesterday with no pin or snooze keeping it out", () => {
    expect(threadResolved(thread("put", now, { archivedAt: now }), now)).toBe(true);
    expect(threadResolved(thread("quiet", at(4, 23)), now)).toBe(true);
    expect(threadResolved(thread("yesterday", at(5, 0)), now)).toBe(false);
    expect(threadResolved(thread("quiet family", at(-3), { treeActivityAt: now }), now)).toBe(false);
    expect(threadResolved(thread("pinned", at(-3), { pinnedAt: 1 }), now)).toBe(false);
    expect(threadResolved(thread("snoozed", at(-3), { snoozedUntil: now + 1000 }), now)).toBe(false);
  });

  it("reads further pages until an open day is complete, then waits for the reader inside Resolved", () => {
    const grows = (roots: ThreadSummary[], collapsed: string[] = [], hasMore = true) => {
      const last = roots.at(-1);
      return sidebarListGrows({ end: last ? sidebarPlace(last.lastActivityAt, now) : null, hasMore, collapsed });
    };
    const resolvedOpen = sidebarFoldKey.resolved("threads");
    const recent = thread("recent", now - 1000);
    expect(grows([recent, thread("b", at(6))])).toBe(true);
    expect(grows([recent, thread("b", at(6))], [], false)).toBe(false);
    expect(grows([recent, thread("b", at(6))], [sidebarDayKey("today")])).toBe(false);
    expect(grows([thread("a", at(6)), thread("b", at(5))])).toBe(false);
    expect(grows([thread("a", at(6)), thread("b", at(5))], [sidebarDayKey("yesterday")])).toBe(true);
    expect(grows([thread("a", at(6)), thread("b", at(6, 1))], [sidebarDayKey("today"), resolvedOpen])).toBe(true);
    expect(grows([thread("a", at(6)), thread("b", at(3))], [resolvedOpen])).toBe(false);
    expect(grows([])).toBe(true);
  });

  it("keeps the threads that need you in a folded day, and the open thread, but not the rest", () => {
    const page = (fetched: ThreadSummary[], limit = 12) => sidebarThreadPage({ projectId: "project", fetched, selected: null, filter: "active", limit, now });
    const fetched = [
      thread("today", at(6)),
      thread("waiting", at(5, 16), { activity: "waiting" }),
      thread("unread", at(5, 14), { unread: true }),
      thread("open", at(5, 14)),
      thread("quiet", at(5, 14)),
      thread("parent", at(5, 10)),
      thread("working child", at(5, 10), { parentThreadId: "parent", parentRelation: "subagent", activity: "running" }),
      // A finished subagent is never opened, so its unread mark says nothing about its parent.
      thread("helped", at(5, 10)),
      thread("done child", at(5, 10), { parentThreadId: "helped", parentRelation: "subagent", unread: true }),
    ];
    const list = sidebarDayList({ pages: [page(fetched)], pinnedOnly: false, activeId: "open", now });
    const yesterday = list.sections.find((section) => section.day === "yesterday")!;
    expect(list.shownInDay(yesterday.roots, false).map((root) => root.id)).toEqual(["waiting", "unread", "open", "parent"]);
    expect(list.shownInDay(yesterday.roots, true).map((root) => root.id)).toEqual(["waiting", "unread", "quiet", "open", "parent", "helped"]);
    // Pinned, Snoozed and Resolved fold to their headings, keeping only the open thread.
    expect(list.shown(yesterday.roots, false).map((root) => root.id)).toEqual(["open"]);
  });

  it("adds the threads that need you from past the loaded pages to their days, without letting them stop the list reading on", () => {
    const page = (fetched: ThreadSummary[], limit: number) => sidebarThreadPage({ projectId: "project", fetched, selected: null, filter: "active", limit, now });
    const loaded = page([thread("today", at(6)), thread("yesterday", at(5)), thread("more", at(5, 1))], 2);
    // An older host ignores the filter and answers with every thread, so only those that need you count.
    const needsYou = page([thread("yesterday", at(5), { unread: true }), thread("stale", at(-20)), thread("old unread", at(-20), { unread: true })], 50);
    const list = sidebarDayList({ pages: [loaded], needsYou, pinnedOnly: false, activeId: null, now });
    // The old unread thread is resolved by its age, and lies past where the loaded pages are whole.
    expect(list.sections.map((section) => [section.day, section.roots.map((root) => root.id)])).toEqual([
      ["today", ["today"]],
      ["yesterday", ["yesterday"]],
    ]);
    expect(list.resolved).toEqual({ roots: [], hasMore: true });
    expect(list.all.find((row) => row.id === "yesterday")?.unread).toBe(false);
    expect(list.end).toBe("yesterday");
    expect(sidebarListGrows({ end: list.end, hasMore: list.hasMore, collapsed: [sidebarDayKey("yesterday")] })).toBe(true);
    expect(sidebarDayList({ pages: [loaded], needsYou, pinnedOnly: true, activeId: null, now }).rest).toEqual([]);
  });

  it("never resolves a thread by its age while it or a sub thread waits on the person, so its project still counts it", () => {
    const page = (fetched: ThreadSummary[]) => sidebarThreadPage({ projectId: "project", fetched, selected: null, filter: "active", limit: 10, now });
    const waiting = thread("waiting", at(-3), { activity: "waiting" });
    const parent = thread("parent", at(-3));
    const child = thread("child", at(-3), { parentThreadId: "parent", activity: "waiting" });
    const quiet = thread("quiet", at(-3));
    const list = sidebarDayList({ pages: [page([waiting, parent, child, quiet])], pinnedOnly: false, activeId: null, now });
    expect(list.rest.map((root) => root.id).sort()).toEqual(["parent", "waiting"]);
    expect(list.resolved.roots.map((root) => root.id)).toEqual(["quiet"]);
    expect(threadResolved(waiting, now)).toBe(false);
    expect(threadResolved({ ...waiting, activity: "idle" }, now)).toBe(true);
    expect(threadResolved({ ...waiting, archivedAt: now }, now)).toBe(true);
  });

  it("merges the threads put in Resolved with the quiet ones, newest work first, as far as both reads are whole", () => {
    const page = (fetched: ThreadSummary[], limit: number, filter: "active" | "archived" = "active") => sidebarThreadPage({ projectId: "project", fetched, selected: null, filter, limit, now });
    const active = [thread("today", at(6)), thread("quiet", at(-2)), thread("quieter", at(-10)), thread("unread", at(-30))];
    const put = [thread("put", at(5), { archivedAt: now }), thread("put earlier", at(-5), { archivedAt: now }), thread("put long ago", at(-20), { archivedAt: now })];
    const listed = page(active, 3);
    const resolved = page(put, 2, "archived");
    const ids = (activeId: string | null) => sidebarDayList({ pages: [listed], resolved, pinnedOnly: false, activeId, now }).resolved.roots.map((root) => root.id);
    // The list reads on past "quieter", and the put read past "put earlier", so neither may yet hold what lies between.
    expect(ids(null)).toEqual(["put", "quiet", "put earlier"]);
    expect(ids("quieter")).toEqual(["put", "quiet", "put earlier", "quieter"]);
    const whole = sidebarDayList({ pages: [page(active, 12)], resolved: page(put, 12, "archived"), pinnedOnly: false, activeId: null, now });
    expect(whole.resolved).toMatchObject({ hasMore: false });
    expect(whole.resolved.roots.map((root) => root.id)).toEqual(["put", "quiet", "put earlier", "quieter", "put long ago", "unread"]);
    expect(whole.sections.map((section) => section.day)).toEqual(["today"]);
    expect(sidebarDayList({ pages: [listed], resolved, pinnedOnly: true, activeId: null, now }).resolved).toEqual({ roots: [], hasMore: false });
  });

  it("pages Resolved from its read while open, and folded holds no more than the open thread when that one was put there", () => {
    const read = [thread("put", at(5), { archivedAt: now })];
    expect(resolvedRows(true, read, null)).toBe(read);
    expect(resolvedRows(false, read, thread("open", now))).toBeUndefined();
    expect(resolvedRows(false, read, thread("open", now, { archivedAt: now }))).toEqual([]);
    // Still reading, it holds the open thread as it would folded.
    expect(resolvedRows(true, undefined, thread("open", now, { archivedAt: now }))).toEqual([]);
  });

  it("keeps the saved folds the list still has and drops the project groups and folds a day now starts with", () => {
    const saved = [
      "snoozed",
      "project:one",
      "pinned:one",
      "snoozed-open:one",
      "pinned:threads",
      "snoozed-open:threads",
      "resolved-open:threads",
      "thread-closed:a",
      "thread-open:b",
      "day-closed:today",
      "day-open:older",
    ];
    expect(saved.filter(liveSidebarFold)).toEqual(["pinned:threads", "snoozed-open:threads", "resolved-open:threads", "thread-closed:a", "thread-open:b", "day-closed:today"]);
    // Yesterday used to start open, so folding it saved a key; it starts folded now.
    expect(["day-closed:yesterday", "day-open:today", "day-closed:recent", "day-open:yesterday"].filter(liveSidebarFold)).toEqual(["day-closed:recent", "day-open:yesterday"]);
  });
});

describe("a project's own choices of how it lists its threads", () => {
  const ids = (roots: readonly ThreadSummary[]) => roots.map((root) => root.id);
  const page = (fetched: ThreadSummary[], limit = 12, filter: "active" | "archived" = "active", order?: "activity" | "created") =>
    sidebarThreadPage({ projectId: "keeps", fetched, selected: null, filter, limit, now, order });
  /** A thread of the project that keeps its quiet threads, started at `createdAt` and last at work at `lastActivityAt`. */
  const kept = (id: string, createdAt: number, lastActivityAt: number, values: Partial<ThreadSummary> = {}) => thread(id, lastActivityAt, { projectId: "keeps", createdAt, ...values });

  it("resolves only what was put there in a project that turned resolving by age off, and by age when the project says nothing", () => {
    const quiet = thread("quiet", at(-3));
    expect(threadResolved(quiet, now)).toBe(true);
    expect(threadResolved(quiet, now, projectThreadPrefs(undefined))).toBe(true);
    expect(threadResolved(quiet, now, { autoResolve: false })).toBe(false);
    expect(threadResolved(quiet, now, projectThreadPrefs({ autoResolve: false }))).toBe(false);
    expect(threadResolved({ ...quiet, archivedAt: now }, now, { autoResolve: false })).toBe(true);
  });

  it("counts a project's resolved threads from the start of yesterday, or only those put there when it resolves nothing by age", () => {
    expect(quietBeforeFor(undefined, now)).toBe(resolvedBefore(now));
    expect(quietBeforeFor({ autoResolve: true }, now)).toBe(at(5, 0));
    expect(quietBeforeFor(projectThreadPrefs({ autoResolve: false }), now)).toBe(0);
  });

  it("keeps a project's quiet threads in its rows when it does not resolve by age, and its Resolved holds only what was put there", () => {
    const fetched = [thread("today", at(6)), thread("kept quiet", at(-3), { projectId: "keeps" }), thread("quiet", at(-4))];
    const put = page([thread("kept put", at(-1), { projectId: "keeps", archivedAt: now })], 12, "archived");
    const list = sidebarDayList({ pages: [page(fetched)], resolved: put, pinnedOnly: false, activeId: null, now, autoResolves: (id) => id !== "keeps" });
    expect(ids(list.rest)).toEqual(["today", "kept quiet"]);
    expect(ids(list.resolved.roots)).toEqual(["kept put", "quiet"]);
    // The list still reads on only until its pages reach Resolved, whichever project their last thread is in.
    expect(list.end).toBe("resolved");
    const everyProject = sidebarDayList({ pages: [page(fetched)], resolved: put, pinnedOnly: false, activeId: null, now });
    expect(ids(everyProject.rest)).toEqual(["today"]);
    expect(ids(everyProject.resolved.roots)).toEqual(["kept put", "kept quiet", "quiet"]);
  });

  it("adds a project's own read to its rows without moving where the list's pages end, so the list reads on as before", () => {
    const listed = page([thread("a", at(6)), kept("k1", at(5, 10), at(5, 10)), thread("b", at(5, 9)), kept("k2", at(-2), at(-2))], 3);
    const own = page([kept("k1", at(5, 10), at(5, 10)), kept("k2", at(-2), at(-2)), kept("k3", at(-3), at(-3))], 2);
    const list = sidebarDayList({
      pages: [listed],
      pinnedOnly: false,
      activeId: null,
      now,
      autoResolves: (id) => id !== "keeps",
      projectPages: [{ projectIds: ["keeps"], order: "activity", page: own }],
    });
    expect(ids(list.rest)).toEqual(["a", "k1", "b", "k2"]);
    expect(list.all.map((row) => row.id)).toContain("k2");
    expect(list).toMatchObject({ end: "yesterday", hasMore: true });
    expect(list.resolved.roots).toEqual([]);
    expect(sidebarDayList({ pages: [listed], pinnedOnly: true, activeId: null, now, projectPages: [{ projectIds: ["keeps"], order: "activity", page: own }] }).rest).toEqual([]);
  });

  it("by when threads started, holds a project's roots only as far as its own read reaches, but never hides one at work or the open one", () => {
    const rows = [
      kept("old busy", at(-10), at(6, 9), { activity: "running" }),
      kept("new", at(6, 8), at(6, 8)),
      kept("old touched", at(-9), at(6, 7)),
      kept("mid", at(4), at(4)),
      kept("late", at(2), at(2)),
    ];
    const byStart = [...rows].sort((a, b) => b.createdAt - a.createdAt);
    const own = page(byStart, 2, "active", "created");
    expect([ids(own.rest), own.hasMore]).toEqual([["new", "mid"], true]);
    const list = (activeId: string | null) =>
      sidebarDayList({ pages: [page(rows.slice(0, 3))], pinnedOnly: false, activeId, now, autoResolves: () => false, projectPages: [{ projectIds: ["keeps"], order: "created", page: own }] });
    // "old touched" lies past "mid", the last the project's read holds, and the read has not reached what lies between.
    expect(ids(list(null).rest)).toEqual(["old busy", "new", "mid"]);
    expect(ids(list("old touched").rest)).toEqual(["old busy", "new", "old touched", "mid"]);
    const groups = projectGroups([{ id: "keeps", name: "keeps", prefs: { threadOrder: "created" } }], list(null).rest, list(null).all);
    expect(ids(groups[0]!.roots)).toEqual(["new", "mid", "old busy"]);
    const whole = page(byStart, 12, "active", "created");
    expect(
      ids(sidebarDayList({ pages: [], pinnedOnly: false, activeId: null, now, autoResolves: () => false, projectPages: [{ projectIds: ["keeps"], order: "created", page: whole }] }).rest),
    ).toEqual(["old busy", "new", "old touched", "mid", "late"]);
  });

  it("reads a project's own list on by itself until its group holds a press of Show N more past its rows", () => {
    expect(projectPageGrows({ hasMore: true, hidden: 9, limit: 12 })).toBe(true);
    expect(projectPageGrows({ hasMore: true, hidden: 10, limit: 12 })).toBe(false);
    expect(projectPageGrows({ hasMore: false, hidden: 0, limit: 12 })).toBe(false);
    expect(projectPageGrows({ hasMore: true, hidden: 0, limit: 400 })).toBe(false);
  });
});

describe("a project's rows under their days", () => {
  const days = (rows: ThreadSummary[], order?: "activity" | "created") => projectDaySections(rows, rows, now, order).map(({ label, roots }) => [label, ...roots.map((root) => root.id)]);

  it("leads with today's rows unlabelled, labels the later days that hold rows, and files a tree kept past yesterday under the days it falls in", () => {
    expect(days([thread("new", now - 1000), thread("morning", at(6, 9)), thread("waiting", at(2), { activity: "waiting" })])).toEqual([
      [null, "new", "morning"],
      ["Previous 7 days", "waiting"],
    ]);
  });

  it("splits what is older than yesterday into the previous 7 days, the previous 30, then each calendar month, with its year when not this one", () => {
    const month = (index: number, day: number, year = 2026) => new Date(year, index, day, 12).getTime();
    const rows = [
      thread("yesterday", at(5)),
      thread("this week", at(2)),
      thread("seven days back", new Date(2026, 9, 30, 0, 30).getTime()),
      thread("eight days back", new Date(2026, 9, 29, 23, 30).getTime()),
      thread("three weeks back", month(9, 20)),
      thread("thirty days back", month(9, 7)),
      thread("early october", month(9, 6)),
      thread("october first", month(9, 1)),
      thread("september", month(8, 15)),
      thread("last december", month(11, 24, 2025)),
      thread("last november", month(10, 30, 2025)),
    ];
    expect(days(rows)).toEqual([
      ["Yesterday", "yesterday"],
      ["Previous 7 days", "this week", "seven days back"],
      ["Previous 30 days", "eight days back", "three weeks back", "thirty days back"],
      ["October", "early october", "october first"],
      ["September", "september"],
      ["December 2025", "last december"],
      ["November 2025", "last november"],
    ]);
    // Only the headings that hold rows: nothing from yesterday or the past week leaves theirs out.
    expect(days([thread("new", now - 1000), thread("september", month(8, 15))])).toEqual([
      [null, "new"],
      ["September", "september"],
    ]);
  });

  it("keeps a held row under the day of the row above it, so no row moves for work it got since", () => {
    expect(days([thread("old", at(5)), thread("woke", now - 1000)])).toEqual([["Yesterday", "old", "woke"]]);
    const september = thread("september", new Date(2026, 8, 15).getTime());
    expect(days([thread("new", now - 1000), september, thread("this week", at(2)), thread("october", new Date(2026, 9, 3).getTime())])).toEqual([
      [null, "new"],
      ["September", "september", "this week", "october"],
    ]);
  });

  it("files a project listed by when its threads started under the day each started, however recent its work", () => {
    const fresh = thread("fresh", now - 1000, { createdAt: now - 1000 });
    const started = thread("started yesterday", now - 500, { createdAt: at(5, 9) });
    const old = thread("old", at(6, 10), { createdAt: at(1) });
    expect(days([fresh, started, old])).toEqual([[null, "fresh", "started yesterday", "old"]]);
    const august = thread("august", now - 200, { createdAt: new Date(2026, 7, 9).getTime() });
    expect(days([fresh, started, old, august], "created")).toEqual([
      [null, "fresh"],
      ["Yesterday", "started yesterday"],
      ["Previous 7 days", "old"],
      ["August", "august"],
    ]);
    // Held, a row that arrived above keeps the later rows under its day, as by latest work.
    expect(days([started, fresh], "created")).toEqual([["Yesterday", "started yesterday", "fresh"]]);
  });
});
