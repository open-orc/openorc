import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({ platform: "darwin", onTheme: () => () => {}, setTheme: () => {}, openExternal: () => {}, reportError: vi.fn() }));
vi.hoisted(() => Object.assign(window, { openorc: bridge }));
vi.mock("./lib/rpc", () => ({ core: { call: vi.fn(async () => []), onReady: () => () => {}, onPush: () => () => {} } }));
vi.mock("./components/Sidebar", () => ({ Sidebar: () => null, WindowNav: () => null }));
vi.mock("./components/NewThreadMascot", () => ({ NewThreadMascot: () => null }));
vi.mock("./components/Composer", () => ({ Composer: () => <textarea aria-label="Message" />, ComposerChoice: () => null }));
vi.mock("./components/Panel", () => ({ Panel: () => null, PanelToggle: () => null }));
vi.mock("./lib/client", async (original) => {
  const project = { id: "project", name: "Project", rootPath: "/fixture", settings: {} };
  const data: Record<string, unknown> = {
    "projects.list": [project],
    "workspace.get": null,
    "system.info": { harnesses: [{ id: "codex", state: "ready" }], gh: { installed: false } },
    "app.settings.get": { defaultPermissionMode: "review", defaultWorkspaceMode: "current" },
    "agents.updates.get": undefined,
    "orchestration.availability": { enabled: false },
    "account.status": undefined,
  };
  const empty: unknown[] = [];
  return {
    ...(await original<object>()),
    useRpc: (method: string) => ({ data: method in data ? data[method] : empty, isSuccess: true, refetch: vi.fn() }),
    useRpcMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
    invalidateTags: vi.fn(),
  };
});

/** The move dialog, failing while told to. */
const move = vi.hoisted(() => ({ failing: true }));
vi.mock("./components/ThreadMoveDialog", async () => {
  const { useUi } = await import("./lib/ui");
  return {
    ThreadMoveDialog: () => {
      const threadId = useUi((s) => s.moveThreadId);
      if (!threadId) return null;
      if (move.failing) throw new Error("Move dialog failed");
      return <div role="dialog">Move {threadId}</div>;
    },
  };
});

import { App } from "./App";
import { useRouter } from "./lib/router";
import { useUi } from "./lib/ui";

beforeEach(() => {
  move.failing = true;
  bridge.reportError.mockReset();
  // React and the reporter both write a caught error to the console.
  vi.spyOn(console, "error").mockImplementation(() => {});
  useRouter.setState({ route: { view: "newthread", projectId: "project" }, history: [], future: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("closes a dialog that failed, so no later screen brings it back and asking again opens it afresh", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  );
  act(() => useUi.getState().setMoveThread("t1"));
  expect(bridge.reportError).toHaveBeenCalledWith(expect.objectContaining({ kind: "caught", where: "dialog:move-thread", message: "Move dialog failed" }));
  expect(useUi.getState().moveThreadId).toBeNull();
  move.failing = false;
  // Another route: the move asked for before is not drawn over it.
  act(() => useRouter.setState({ route: { view: "newthread", projectId: "project" } }));
  expect(screen.queryByText("Move t1")).toBeNull();
  act(() => useUi.getState().setMoveThread("t1"));
  expect(screen.getByText("Move t1")).toBeTruthy();
});

it("draws Resolve all threads' confirm itself from the store, so the menu that asked for it may close", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => useUi.getState().setResolveAll({ projectId: "project", name: "Project" }));
  expect(screen.getByRole("dialog", { name: "Resolve threads in Project?" })).toBeTruthy();
  act(() => useUi.getState().setResolveAll(null));
  expect(screen.queryByRole("dialog")).toBeNull();
});
