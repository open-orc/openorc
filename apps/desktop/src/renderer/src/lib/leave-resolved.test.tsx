import { WORKSPACE_ID, type OrclingGroup, type Thread } from "@openorc/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./rpc", () => ({ core: { call: vi.fn(), onPush: () => () => {} } }));

import { queryClient } from "./client";
import { goesWith, leaveAllResolved, leaveResolved, type FamilyThread } from "./leave-resolved";
import { core } from "./rpc";
import { openThread, useRouter, type Route } from "./router";
import { useThreadTabs, type TabRoute } from "./thread-tabs";

const RESOLVED_AT = 1_000;
const EARLIER = 500;
const root = { id: "root", projectId: "p1", parentThreadId: null, parentRelation: null, archivedAt: RESOLVED_AT } satisfies FamilyThread & Pick<Thread, "projectId">;

/**
 * A family as the core has it after `root` was resolved: what went with it, what a pin kept out, what was resolved on
 * its own before, and a thread apart.
 */
const family: Record<string, FamilyThread> = {
  root,
  child: { id: "child", parentThreadId: "root", parentRelation: "started", archivedAt: RESOLVED_AT },
  grandchild: { id: "grandchild", parentThreadId: "child", parentRelation: "started", archivedAt: RESOLVED_AT },
  helper: { id: "helper", parentThreadId: "root", parentRelation: "subagent", archivedAt: null },
  pinned: { id: "pinned", parentThreadId: "root", parentRelation: "started", archivedAt: null },
  underPinned: { id: "underPinned", parentThreadId: "pinned", parentRelation: "started", archivedAt: null },
  helperOfPinned: { id: "helperOfPinned", parentThreadId: "pinned", parentRelation: "subagent", archivedAt: null },
  earlier: { id: "earlier", parentThreadId: "root", parentRelation: "started", archivedAt: EARLIER },
  underEarlier: { id: "underEarlier", parentThreadId: "earlier", parentRelation: "started", archivedAt: EARLIER },
  helperOfEarlier: { id: "helperOfEarlier", parentThreadId: "earlier", parentRelation: "subagent", archivedAt: null },
  other: { id: "other", parentThreadId: null, parentRelation: null, archivedAt: null },
  group: { id: "group", parentThreadId: null, parentRelation: null, archivedAt: RESOLVED_AT },
};
const known = new Map<string, FamilyThread | null>(Object.entries(family));

describe("which shown threads go with a resolved one", () => {
  it.each([
    { id: "root", goes: true, why: "the resolved thread itself" },
    { id: "child", goes: true, why: "a child resolved with it" },
    { id: "grandchild", goes: true, why: "a grandchild resolved with it" },
    { id: "helper", goes: true, why: "a subagent, which goes with its parent" },
    { id: "pinned", goes: false, why: "a pinned child, which stays out" },
    { id: "underPinned", goes: false, why: "a child of a pinned child" },
    { id: "helperOfPinned", goes: false, why: "a subagent of a pinned child" },
    { id: "earlier", goes: false, why: "a child resolved on its own before" },
    { id: "underEarlier", goes: false, why: "a thread resolved with that child before" },
    { id: "helperOfEarlier", goes: false, why: "a subagent of that child" },
    { id: "other", goes: false, why: "a thread of no family" },
  ])("$why: $goes", ({ id, goes }) => {
    expect(goesWith(root, id, known)).toBe(goes);
  });

  it("asks for the next thread up while it is unread, and keeps a thread whose read failed", () => {
    expect(goesWith(root, "grandchild", new Map())).toBe("grandchild");
    expect(goesWith(root, "grandchild", new Map([["grandchild", family.grandchild!]]))).toBe("child");
    expect(goesWith(root, "grandchild", new Map([...known, ["child", null]]))).toBe(false);
  });

  it("keeps a thread more than eight steps under it", () => {
    const deep = new Map<string, FamilyThread>();
    for (let depth = 1; depth <= 9; depth++) deep.set(`t${depth}`, { id: `t${depth}`, parentThreadId: depth === 1 ? "root" : `t${depth - 1}`, parentRelation: "started", archivedAt: RESOLVED_AT });
    expect(goesWith(root, "t8", deep)).toBe(true);
    expect(goesWith(root, "t9", deep)).toBe(false);
  });
});

const router = () => useRouter.getState();
/** The tabs still in the strip, by what each holds. */
const holding = () => {
  const { tabs, leaving } = useThreadTabs.getState();
  return tabs.filter((tab) => !leaving.includes(tab.id)).map((tab) => tab.route);
};
const thread = (threadId: string): TabRoute => ({ view: "thread", threadId });

/** The window on `panes`, focused on the first, or on another screen; then its tabs, the first of them current. */
function given(on: string[] | Route, tabs: TabRoute[]): void {
  const route = Array.isArray(on) ? thread(on[0]!) : on;
  useRouter.setState({ route, threadIds: Array.isArray(on) ? on : [], history: [], future: [] });
  useThreadTabs.setState({ tabs: tabs.map((route, index) => ({ id: `tab${index}`, route })), active: "tab0", leaving: [] });
}

/** The group chats of Orclings the core lists. */
let groups: OrclingGroup[] = [];

/** The core's answer: a thread of the family, or the Orclings' conversations. */
function answer(method: string, params: unknown): unknown {
  if (method === "threads.get") return family[(params as { id: string }).id] ?? null;
  if (method === "orclings.groups.list") return groups;
  return method === "orclings.list" ? [] : null;
}

/** Reads of threads wait until each is answered by its id; the rest answer at once. */
function readsWait(): Map<string, () => void> {
  const waiting = new Map<string, () => void>();
  vi.mocked(core.call).mockImplementation(((method: string, params: { id: string }) =>
    method === "threads.get" ? new Promise((resolve) => waiting.set(params.id, () => resolve(answer(method, params)))) : Promise.resolve(answer(method, params))) as never);
  return waiting;
}

beforeEach(() => {
  // A closed tab folds away on a timer; fake ones keep a fold from one test out of the next.
  vi.useFakeTimers();
  groups = [];
  queryClient.clear();
  vi.mocked(core.call).mockImplementation(async (method: string, params: unknown) => answer(method, params) as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(core.call).mockReset();
});

describe("leaving a thread the person resolved", () => {
  it("takes a window on it alone to a new thread in its project, as a step Back returns over", async () => {
    given(["root"], [thread("root")]);
    await leaveResolved(root);
    expect(router().route).toEqual({ view: "newthread", projectId: "p1" });
    expect(router().history).toEqual([thread("root")]);
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }]);
    router().back();
    expect(router().route).toEqual(thread("root"));
  });

  it("closes just its pane in a split, without a step to go back over", async () => {
    given(["root", "other"], [thread("root")]);
    await leaveResolved(root);
    expect(router()).toMatchObject({ route: thread("other"), threadIds: ["other"], history: [] });
    expect(holding()).toEqual([thread("other")]);
  });

  it("closes the panes of threads resolved with it, and keeps a pinned child's and those under it", async () => {
    given(["grandchild", "pinned", "underPinned"], [thread("grandchild")]);
    await leaveResolved(root);
    expect(router()).toMatchObject({ route: thread("pinned"), threadIds: ["pinned", "underPinned"] });
  });

  it("takes a split of it and a child resolved with it to a new thread in its project", async () => {
    given(["root", "child"], [thread("root")]);
    await leaveResolved(root);
    expect(router().route).toEqual({ view: "newthread", projectId: "p1" });
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }]);
  });

  it("keeps a child resolved on its own before, which this resolve left as it was", async () => {
    given(["root", "earlier"], [thread("root"), thread("underEarlier")]);
    await leaveResolved(root);
    expect(router()).toMatchObject({ route: thread("earlier"), threadIds: ["earlier"] });
    expect(holding()).toEqual([thread("earlier"), thread("underEarlier")]);
  });

  it("leaves a subagent of the resolved thread, which goes with it", async () => {
    given(["helper"], [thread("helper")]);
    await leaveResolved(root);
    expect(router().route).toEqual({ view: "newthread", projectId: "p1" });
  });

  it("closes the other tabs that hold it or a thread resolved with it, and stays where it is", async () => {
    given(["other"], [thread("other"), thread("root"), thread("child"), thread("pinned")]);
    await leaveResolved(root);
    expect(router()).toMatchObject({ route: thread("other"), history: [] });
    expect(holding()).toEqual([thread("other"), thread("pinned")]);
    expect(useThreadTabs.getState().active).toBe("tab0");
  });

  it("closes its tab when the new thread it goes to is another tab's", async () => {
    given(["root"], [thread("root"), { view: "newthread", projectId: "p1" }]);
    await leaveResolved(root);
    expect(router().route).toEqual({ view: "newthread", projectId: "p1" });
    expect(useThreadTabs.getState().active).toBe("tab1");
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }]);
  });

  it("stays on a screen that is not a thread, while the tabs behind it close and the current one turns to a new thread", async () => {
    given({ view: "settings", section: "general" }, [thread("root"), thread("other"), thread("child")]);
    await leaveResolved(root);
    expect(router()).toMatchObject({ route: { view: "settings", section: "general" }, history: [] });
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }, thread("other")]);
    expect(useThreadTabs.getState().active).toBe("tab0");
  });

  it("hands the current tab behind another screen to a tab that already holds the project's new thread", async () => {
    given({ view: "tasks" }, [thread("root"), { view: "newthread", projectId: "p1" }]);
    await leaveResolved(root);
    expect(router().route).toEqual({ view: "tasks" });
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }]);
    expect(useThreadTabs.getState().active).toBe("tab1");
  });

  it("leaves a window the person took elsewhere before the core answered where it is", async () => {
    given(["root"], [thread("root")]);
    openThread("other");
    await leaveResolved(root);
    expect(router()).toMatchObject({ route: thread("other"), history: [thread("root")] });
    expect(holding()).toEqual([thread("other")]);
  });

  it("leaves a window the person took elsewhere while the family was read where it is", async () => {
    const waiting = readsWait();
    given(["child"], [thread("child")]);
    const leaving = leaveResolved(root);
    await vi.waitFor(() => expect(waiting.has("child")).toBe(true));
    openThread("other");
    waiting.get("child")!();
    await leaving;
    expect(router()).toMatchObject({ route: thread("other"), history: [thread("child")] });
  });

  it("leaves the thread itself at once, while another tab's thread is still being read", async () => {
    const waiting = readsWait();
    given(["root"], [thread("root"), thread("other"), thread("child")]);
    const leaving = leaveResolved(root);
    await vi.waitFor(() => expect(waiting.has("other")).toBe(true));
    expect(router().route).toEqual({ view: "newthread", projectId: "p1" });
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }, thread("other"), thread("child")]);
    // The tab of a child resolved with it closes once the family is read.
    waiting.get("child")!();
    waiting.get("other")!();
    await leaving;
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }, thread("other")]);
  });

  it("keeps a thread it cannot read, and does nothing for a thread that is not resolved", async () => {
    vi.mocked(core.call).mockImplementation(async (method: string, params: unknown) => {
      if (method === "threads.get") throw new Error("OpenOrc stopped before answering.");
      return answer(method, params) as never;
    });
    given(["child", "root"], [thread("child")]);
    await leaveResolved(root);
    expect(router()).toMatchObject({ route: thread("child"), threadIds: ["child"] });
    await leaveResolved({ ...root, id: "child", archivedAt: null });
    expect(router()).toMatchObject({ route: thread("child"), threadIds: ["child"] });
  });

  it("stays on a group chat of Orclings, which the Orclings list whether resolved or not", async () => {
    groups = [{ threadId: "group", title: "Rini and Bo", memberIds: ["rini", "bo"], createdAt: 0 }];
    given(["group"], [thread("group")]);
    await leaveResolved({ id: "group", projectId: WORKSPACE_ID, archivedAt: RESOLVED_AT });
    expect(router()).toMatchObject({ route: thread("group"), threadIds: ["group"], history: [] });
    expect(holding()).toEqual([thread("group")]);
  });

  it("stays when it cannot tell whether the thread is a conversation of Orclings", async () => {
    vi.mocked(core.call).mockRejectedValue(new Error("OpenOrc stopped before answering."));
    given(["root"], [thread("root")]);
    const leaving = leaveResolved(root);
    // A failed read is tried once more after a pause.
    await vi.runAllTimersAsync();
    await leaving;
    expect(router()).toMatchObject({ route: thread("root"), history: [] });
  });
});

describe("leaving the threads a project resolved at once", () => {
  /** What the core answers a resolve of the project's threads: the threads that went, and the helpers under them. */
  const went = (resolved: string[], subagents: string[] = []) => ({ resolved, subagents });

  it("takes a window on one of them alone to a new thread in the project, as a step Back returns over", () => {
    given(["child"], [thread("child")]);
    leaveAllResolved(went(["root", "child", "other"]), "p1");
    expect(router().route).toEqual({ view: "newthread", projectId: "p1" });
    expect(router().history).toEqual([thread("child")]);
    expect(holding()).toEqual([{ view: "newthread", projectId: "p1" }]);
  });

  it("closes just their panes in a split, and keeps the thread beside them", () => {
    given(["root", "pinned", "child"], [thread("root")]);
    leaveAllResolved(went(["root", "child"]), "p1");
    expect(router()).toMatchObject({ route: thread("pinned"), threadIds: ["pinned"], history: [] });
  });

  it("leaves an open thread that did not go where it is, closing only the tabs of those that went, with no read of the core", () => {
    given(["pinned"], [thread("pinned"), thread("root"), thread("child")]);
    leaveAllResolved(went(["root", "child"]), "p1");
    expect(router()).toMatchObject({ route: thread("pinned"), threadIds: ["pinned"], history: [] });
    expect(holding()).toEqual([thread("pinned")]);
    expect(core.call).not.toHaveBeenCalled();
  });

  it("leaves a helper of a thread that went, which goes with it, as for a single Resolve", () => {
    given(["helper"], [thread("helper")]);
    leaveAllResolved(went(["root"], ["helper"]), "p1");
    expect(router().route).toEqual({ view: "newthread", projectId: "p1" });
    given(["pinned", "helper"], [thread("pinned"), thread("helper")]);
    leaveAllResolved(went(["root"], ["helper"]), "p1");
    expect(router()).toMatchObject({ route: thread("pinned"), threadIds: ["pinned"] });
    expect(holding()).toEqual([thread("pinned")]);
  });

  it("goes to a new thread in No project for the Workspace's threads", () => {
    given(["group"], [thread("group")]);
    leaveAllResolved(went(["group"]), WORKSPACE_ID);
    expect(router().route).toEqual({ view: "newthread", projectId: WORKSPACE_ID });
  });
});
