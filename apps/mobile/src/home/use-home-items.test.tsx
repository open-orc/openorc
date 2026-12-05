// @vitest-environment jsdom
import { NEEDS_YOU_PAGE, THREAD_PAGE } from "@openorc/client";
import { THREAD_PREFS, WORKSPACE_ID, type ProjectSettings, type ThreadSummary } from "@openorc/protocol";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { FakeMac } from "../test-fixtures/fake-mac";
import type { HomeItem } from "./home-items";
import { fixtureProjects, fixtureThreads } from "./test-fixtures/threads";
import { useHomeItems } from "./use-home-items";
import { useChildThreadPages } from "@openorc/client";

/** A Mac with only Workspace, whose pages of threads arrive when the test sends them, by how many each asked for. */
const mac = vi.hoisted(() => ({
  phone: null as FakeMac | null,
  pages: new Map<number, (threads: ThreadSummary[]) => void>(),
  failing: false,
  waiting: [] as ThreadSummary[],
  inboxReads: 0,
  /** How many resolved threads the Mac counts in a project; null for an older Mac, which has no count. */
  resolved: 0 as number | null,
  /** The Workspace's own settings for its threads, when it has some. */
  workspace: null as Partial<ProjectSettings> | null,
  /** A project's own read by when its threads started, answered at once. */
  started: [] as ThreadSummary[],
  /** The time before which each count of resolved threads asked the Mac to count quiet ones. */
  quietBefore: [] as number[],
}));

vi.mock("../client", async () => {
  const { fakeMac } = await import("../test-fixtures/fake-mac");
  mac.phone = fakeMac((method, params) => {
    if (method === "projects.list") return Promise.resolve([]);
    if (method === "projects.get") return Promise.resolve(mac.workspace && { ...fixtureProjects[0]!, id: WORKSPACE_ID, settings: { ...fixtureProjects[0]!.settings, ...mac.workspace } });
    if (method === "inbox.list") {
      mac.inboxReads++;
      return Promise.resolve({ items: [] });
    }
    if (method === "threads.get") return Promise.resolve(mac.waiting.find((thread) => thread.id === (params as { id: string }).id) ?? null);
    if (mac.failing) return Promise.reject(new Error("The phone is not connected to its Mac."));
    if (method === "threads.resolvedCount") mac.quietBefore.push((params as { quietBefore: number }).quietBefore);
    if (method === "threads.resolvedCount") return mac.resolved === null ? Promise.reject(new Error("This is not available from a phone.")) : Promise.resolve(mac.resolved);
    // Nothing was put in Resolved by hand: what it holds is quiet since before yesterday, from the project's own list.
    if ((params as { filter?: string }).filter === "archived") return Promise.resolve([]);
    if ((params as { orderBy?: string }).orderBy === "created") return Promise.resolve(mac.started);
    return new Promise((resolve) => mac.pages.set((params as { limit: number }).limit, resolve as (threads: ThreadSummary[]) => void));
  });
  return mac.phone.module;
});

it("keeps the shown children during a parent page fetch, then shows the new page and count", async () => {
  const parent = { ...threads[0]!, id: "parent", hiddenChildren: 15 };
  const children = Array.from({ length: 20 }, (_, i): ThreadSummary => ({
    ...parent,
    id: `child-${i}`,
    parentThreadId: parent.id,
    parentRelation: "subagent",
    hiddenChildren: 0,
    createdAt: i,
    activity: i === 19 ? "running" : "idle",
  }));
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1)).toBe(true));
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!([parent, ...children.slice(15)]));
  await waitFor(() => expect(outline(home.result.current.items)).toContain("children-more"));
  const first = outline(home.result.current.items);
  act(() => home.result.current.showMoreChildren(WORKSPACE_ID, "parent"));
  expect(outline(home.result.current.items)).toEqual(first);
  await waitFor(() =>
    expect(
      mac
        .phone!.module.queryClient.getQueryCache()
        .findAll({ queryKey: ["threads.list"] })
        .some((query) => (query.queryKey[1] as { childLimits?: Record<string, number> }).childLimits?.["parent"] === 17),
    ).toBe(true),
  );
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!([{ ...parent, hiddenChildren: 3 }, ...children.slice(3)]));
  await waitFor(() => expect(home.result.current.items.filter((item) => item.kind === "thread")).toHaveLength(18));
  expect(home.result.current.items.find((item) => item.kind === "children-more")).toMatchObject({ count: 3 });
});

it("keeps parent page sizes in session memory only and isolates projects", () => {
  const state = renderHook(useChildThreadPages);
  act(() => state.result.current.showMore("p", "parent"));
  expect(state.result.current.params("p")).toEqual({ childLimits: { parent: 17 } });
  expect(state.result.current.params("other")).toEqual({});
  act(() => state.result.current.showMore("p", "parent"));
  expect(state.result.current.limits).toEqual({ parent: 29 });
  state.unmount();
  expect(renderHook(useChildThreadPages).result.current.limits).toEqual({});
});

afterEach(async () => {
  const { savedFolds, toggleFold } = await import("./folds");
  savedFolds().forEach(toggleFold);
  cleanup();
  mac.failing = false;
  mac.resolved = 0;
  mac.workspace = null;
  mac.phone!.shared.clear();
  mac.started = [];
  mac.quietBefore = [];
  mac.waiting = [];
  mac.pages.clear();
  mac.phone!.module.queryClient.clear();
});

/** Today's threads, so they list under Today, which starts open. */
const threads: ThreadSummary[] = Array.from({ length: THREAD_PAGE + 4 }, (_, index) => ({ ...fixtureThreads[0]!, id: `w-${index}`, lastActivityAt: Date.now() - (index + 1) * 1000 }));
const outline = (items: HomeItem[]) =>
  items.map((item) => {
    if (item.kind === "thread") return item.thread.id;
    return item.kind === "group-more" ? `more ${item.count}` : item.kind;
  });
/** The Mac answers the read behind a page of `limit` threads, which asks for one more. */
const answer = (limit: number) => act(async () => mac.pages.get(limit + 1)!(threads.slice(0, limit + 1)));

it("lists a waiting started child whose parent is absent from the read of what needs the person once its family read finds no open parent, and never reads the inbox", async () => {
  const child = { ...threads[0]!, id: "waiting-child", activity: "waiting" as const, parentRelation: "started" as const, parentThreadId: "archived-parent" };
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(NEEDS_YOU_PAGE)).toBe(true));
  await act(async () => mac.pages.get(NEEDS_YOU_PAGE)!([child]));
  // Its family is read by its id, and it waits for that read rather than stand alone for a moment.
  await waitFor(() => expect(mac.pages.has(1)).toBe(true));
  expect(outline(home.result.current.items)).not.toContain("waiting-child");
  // Its parent was put away, so the Mac lists it as a root of its own.
  await act(async () => mac.pages.get(1)!([child]));
  await waitFor(() => expect(outline(home.result.current.items)).toContain("waiting-child"));
  expect(mac.inboxReads).toBe(0);
});

it("lists an unread sub thread under its parent the list's page holds, past the children that page brought, and reads no family for it", async () => {
  const parent = { ...threads[0]!, id: "parent", hiddenChildren: 1 };
  const child = { ...threads[1]!, id: "unread-child", unread: true, parentRelation: "started" as const, parentThreadId: "parent", createdAt: 1 };
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1)).toBe(true));
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!([parent]));
  await waitFor(() => expect(mac.pages.has(NEEDS_YOU_PAGE)).toBe(true));
  await act(async () => mac.pages.get(NEEDS_YOU_PAGE)!([child]));
  // It joins its parent, which stays folded until the reader opens it, and stands nowhere of its own.
  await waitFor(() =>
    expect(home.result.current.items.find((item) => item.kind === "thread" && item.thread.id === "parent")).toMatchObject({ tree: { expanded: false, hasChildren: true, hiddenChildren: 0 } }),
  );
  expect(outline(home.result.current.items)).toEqual(["project", "parent"]);
  const { toggleThreadChildren } = await import("./folds");
  act(() => toggleThreadChildren("parent", false));
  await waitFor(() => expect(outline(home.result.current.items)).toEqual(["project", "parent", "unread-child"]));
  expect(mac.pages.has(1)).toBe(false);
});

it("reads the next page by itself until the threads reach Resolved, keeping its rows meanwhile, then adds the page", async () => {
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1)).toBe(true));
  await answer(THREAD_PAGE);
  const shown = threads.slice(0, 4).map((thread) => thread.id);
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE * 2 + 1)).toBe(true));
  expect(outline(home.result.current.items)).toEqual(["project", ...shown, `more ${THREAD_PAGE - 4}`]);
  await answer(THREAD_PAGE * 2);
  await waitFor(() => expect(outline(home.result.current.items)).toEqual(["project", ...shown, `more ${threads.length - 4}`]));
});

it.each([
  ["the Mac counts some", 3],
  ["an older Mac cannot count", null],
])("ends a project with its Resolved when %s, and reads that project's own once the reader opens it", async (_, counted) => {
  const { toggleFold } = await import("./folds");
  mac.resolved = counted;
  const old = { ...threads[0]!, id: "old", lastActivityAt: Date.now() - 5 * 86_400_000 };
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1)).toBe(true));
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!([threads[0]!]));
  await waitFor(() => expect(outline(home.result.current.items)).toEqual(["project", "w-0", "resolved"]), { timeout: 3_000 });
  mac.pages.clear();
  act(() => toggleFold(`resolved-open:${WORKSPACE_ID}`));
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1)).toBe(true));
  expect(outline(home.result.current.items)).toEqual(["project", "w-0", "resolved", "resolved-none"]);
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!([threads[0]!, old]));
  await waitFor(() => expect(outline(home.result.current.items)).toEqual(["project", "w-0", "resolved", "old"]));
});

it("reads a project that keeps quiet threads in its own order, counts only what was put in its Resolved, and reads no more for it", async () => {
  const { toggleFold } = await import("./folds");
  const daysAgo = (count: number) => Date.now() - count * 86_400_000;
  mac.workspace = { autoResolve: false, threadOrder: "created" };
  mac.phone!.shared.add(THREAD_PREFS);
  mac.resolved = 1;
  const recent = { ...threads[0]!, createdAt: daysAgo(10) };
  const old = { ...threads[0]!, id: "old", lastActivityAt: daysAgo(5), createdAt: daysAgo(6) };
  mac.started = [recent, old];
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1)).toBe(true));
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!([recent]));
  // Started earlier than the old one, the recent thread follows it under a day further back, then the door to what was put away.
  await waitFor(() => expect(outline(home.result.current.items)).toEqual(["project", "day", "old", "day", "w-0", "resolved"]));
  expect(mac.quietBefore.at(-1)).toBe(0);
  act(() => toggleFold(`resolved-open:${WORKSPACE_ID}`));
  // Only what was put there is read: no read of its active list is left waiting.
  await waitFor(() => expect(home.result.current.items.at(-1)).toMatchObject({ kind: "resolved-none", pending: false }));
});

it("lists an older Mac's project as the defaults whatever its settings hold, as that Mac does, since it cannot read by when threads started", async () => {
  // The settings outlived a newer OpenOrc on the Mac, which shares no thread settings now.
  mac.workspace = { autoResolve: false, threadOrder: "created" };
  mac.resolved = 1;
  const old = { ...threads[0]!, id: "old", lastActivityAt: Date.now() - 5 * 86_400_000 };
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1)).toBe(true));
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!([threads[0]!, old]));
  // Quiet since before yesterday, the old thread is in Resolved, which counts it by its age.
  await waitFor(() => expect(outline(home.result.current.items)).toEqual(["project", "w-0", "resolved"]));
  expect(mac.quietBefore.at(-1)).toBeGreaterThan(0);
});

it("shows a thread that needs you from past the loaded pages in its project's group, beside the group's latest", async () => {
  const days = (count: number) => Date.now() - count * 86_400_000;
  const yesterday = Array.from({ length: THREAD_PAGE + 1 }, (_, index): ThreadSummary => ({ ...threads[0]!, id: `yesterday-${index}`, lastActivityAt: days(1) - index }));
  const unread = { ...threads[0]!, id: "unread-past-page", unread: true, lastActivityAt: days(1) - 1000 };
  const home = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(mac.pages.has(THREAD_PAGE + 1) && mac.pages.has(NEEDS_YOU_PAGE)).toBe(true));
  await act(async () => mac.pages.get(THREAD_PAGE + 1)!(yesterday));
  await act(async () => mac.pages.get(NEEDS_YOU_PAGE)!([unread]));
  await waitFor(() => expect(outline(home.result.current.items).slice(0, 7)).toEqual(["project", "day", "yesterday-0", "yesterday-1", "yesterday-2", "yesterday-3", "unread-past-page"]));
});

it("asks again for a list that failed while connected, and leaves a failure while not connected to the header", async () => {
  mac.failing = true;
  const offline = renderHook(() => useHomeItems(false), { wrapper: mac.phone!.wrapper });
  await waitFor(
    () =>
      expect(
        mac
          .phone!.module.queryClient.getQueryCache()
          .findAll({ queryKey: ["threads.list"] })
          .some((query) => query.state.status === "error"),
      ).toBe(true),
    { timeout: 3_000 },
  );
  expect(outline(offline.result.current.items)).toEqual([]);
  offline.unmount();
  const online = renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(outline(online.result.current.items)).toEqual(["retry"]), { timeout: 3_000 });
});

it("prunes only deleted thread folds after checking the Mac, leaving off-page and project folds", async () => {
  const { toggleFold, savedFolds } = await import("./folds");
  mac.waiting = [{ ...threads[0]!, id: "kept" }];
  toggleFold("thread-open:deleted");
  toggleFold("thread-closed:kept");
  toggleFold("project:openorc");
  renderHook(() => useHomeItems(true), { wrapper: mac.phone!.wrapper });
  await waitFor(() => expect(savedFolds()).not.toContain("thread-open:deleted"));
  expect(savedFolds()).toContain("thread-closed:kept");
  expect(savedFolds()).toContain("project:openorc");
});
