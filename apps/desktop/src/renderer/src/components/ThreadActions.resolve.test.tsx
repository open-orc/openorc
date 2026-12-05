import { Menu } from "@base-ui/react/menu";
import type { ProjectSettings, ThreadSummary } from "@openorc/protocol";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** The project's settings as its own read answers them, or `waiting` while that read is on its way; `listed`, as the list of projects has them. */
const host = vi.hoisted(() => ({
  settings: undefined as Partial<ProjectSettings> | undefined,
  waiting: false,
  listed: undefined as Partial<ProjectSettings> | undefined,
  mutate: vi.fn(),
}));

vi.mock("../lib/client", async (original) => ({
  ...(await original<object>()),
  useRpc: (method: string, params: { id?: string }) => {
    if (method === "projects.list") return { isPending: !host.listed, data: host.listed && [{ id: "p1", rootPath: "/repo", settings: host.listed }] };
    if (method === "projects.get" && params.id === "p1")
      return host.waiting ? { isPending: true, data: undefined } : { isPending: false, isSuccess: true, data: { id: "p1", rootPath: "/repo", settings: host.settings } };
    return { isSuccess: false, data: undefined };
  },
  // The thread as the core answers the update: in Resolved after a resolve, out of it after a reopen.
  useRpcMutation: () => ({
    mutate: host.mutate,
    mutateAsync: async (params: { id: string; patch: { archived?: boolean } }) => {
      host.mutate(params);
      return { ...quiet, archivedAt: params.patch.archived ? Date.now() : null };
    },
    isPending: false,
    error: null,
  }),
}));
// Leaving a resolved thread asks the core which conversations are the Orclings'; here, none.
vi.mock("../lib/rpc", () => ({ core: { call: vi.fn(async (method: string) => (method.startsWith("orclings.") ? [] : null)), onPush: () => () => {} } }));
vi.mock("../lib/thread-mutations", () => ({ useThreadMutationPending: () => false }));
vi.mock("../lib/orclings", () => ({ useOrclings: () => [], orclingHome: () => null }));

import { CoversPreview } from "../lib/browser-preview";
import { useRouter } from "../lib/router";
import { ThreadMenuItems, type MenuParts } from "./ThreadActions";

/** A thread whose last work was days ago, never put in Resolved. */
const quiet = {
  id: "t1",
  title: "Thread",
  projectId: "p1",
  agent: "codex",
  activity: "idle",
  unread: false,
  workspaceMode: "current",
  parentThreadId: null,
  pinnedAt: null,
  snoozedUntil: null,
  archivedAt: null,
  lastActivityAt: Date.now() - 5 * 86_400_000,
  queued: [],
} as unknown as ThreadSummary;

function open() {
  return render(
    <Menu.Root open>
      <Menu.Portal>
        <CoversPreview />
        <Menu.Positioner>
          <Menu.Popup>
            <ThreadMenuItems thread={quiet} parts={Menu as unknown as MenuParts} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>,
  );
}

beforeEach(() => {
  host.settings = undefined;
  host.waiting = false;
  host.listed = undefined;
  host.mutate.mockClear();
  Object.assign(window, { openorc: { ...window.openorc, openWindow: vi.fn() } });
  useRouter.setState({ route: { view: "thread", threadId: "t1" }, threadIds: ["t1"], history: [], future: [] });
});
afterEach(cleanup);

it("reopens an old quiet thread where its project resolves threads by age", () => {
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));
  expect(host.mutate).toHaveBeenCalledWith({ id: "t1", patch: { archived: false } });
});

it("resolves an old quiet thread where its project keeps quiet threads in its rows", () => {
  host.settings = { autoResolve: false };
  open();
  expect(screen.queryByRole("menuitem", { name: "Reopen" })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Resolve" }));
  expect(host.mutate).toHaveBeenCalledWith({ id: "t1", patch: { archived: true } });
});

it("judges an old quiet thread by the listed project's settings while the project's own read is on its way", () => {
  host.waiting = true;
  host.listed = { autoResolve: false };
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Resolve" }));
  expect(host.mutate).toHaveBeenCalledWith({ id: "t1", patch: { archived: true } });
});

it("holds Resolve and Reopen until the project's settings are known", () => {
  host.waiting = true;
  open();
  expect(screen.getByRole("menuitem", { name: "Reopen" }).getAttribute("aria-disabled")).toBe("true");
});

it("takes the window off the thread it resolves, to a new thread in its project, though the menu is gone by the answer", async () => {
  host.settings = { autoResolve: false };
  const menu = open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Resolve" }));
  menu.unmount();
  await vi.waitFor(() => expect(useRouter.getState().route).toEqual({ view: "newthread", projectId: "p1" }));
  expect(useRouter.getState().history).toEqual([{ view: "thread", threadId: "t1" }]);
});

it("stays on the thread it reopens", async () => {
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Reopen" }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(useRouter.getState()).toMatchObject({ route: { view: "thread", threadId: "t1" }, threadIds: ["t1"], history: [] });
});
