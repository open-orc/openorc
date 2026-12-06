import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Project, ThreadSummary } from "@openorc/protocol";
import { useLayout } from "../lib/layout";
import { usePanelSessions } from "../lib/panel-tabs";
import { applyDevicePanelPush } from "../lib/panel-workspace";
import { queryClient } from "../lib/client";
import { Panel } from "./Panel";
import { ThreadTools } from "./ThreadTools";
import { mountEditor, placeCaret } from "./composer-editor/testing";

vi.mock("../lib/window", () => ({ useTrafficLights: () => false, useWindowsControls: () => false }));
vi.mock("../panels/MemoryPanel", () => ({ MemoryPanel: () => <div>Project memory</div> }));
vi.mock("../panels/DevicePanel", () => ({ DevicePanel: () => <div>Device screen</div> }));
vi.mock("../panels/TerminalPanel", () => ({ TerminalPanel: ({ id }: { id: string }) => <div>Shell {id}</div> }));
vi.mock("../panels/BrowserPanel", () => ({
  BrowserPanel: ({ id, defaultUrl }: { id: string; defaultUrl: string }) => (
    <div data-testid="browser" data-id={id}>
      {defaultUrl}
    </div>
  ),
}));
const project: Project = {
  id: "project",
  name: "Site",
  rootPath: "/tmp/site",
  gitRemote: null,
  defaultBranch: "main",
  settings: { setupScript: null, worktreeInclude: [], branchPrefix: "openorc", detectedConfigs: [] },
  createdAt: 0,
  updatedAt: 0,
};
const thread = { id: "thread", projectId: project.id, workspaceMode: "current", createdAt: 0 } as ThreadSummary;

beforeEach(() => {
  usePanelSessions.setState({ sessions: {} });
  useLayout.setState({ panelOpen: true, panelTab: "newtab", panelRequest: null, panelThreadId: thread.id, selectedFile: null, selectedChanges: null, panelExpanded: false, previewUrls: {} });
  vi.stubGlobal("openorc", { browser: { setContext: vi.fn(), onReveal: () => () => {}, close: vi.fn(), navigate: vi.fn() } });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

function panelFor(owner: ThreadSummary) {
  return (
    <QueryClientProvider client={queryClient}>
      <Panel context={{ kind: "thread", thread: owner, project }} />
    </QueryClientProvider>
  );
}

function mount() {
  return render(panelFor(thread));
}

function visit(url: string) {
  const address = screen.getByRole("textbox", { name: "Preview address" });
  fireEvent.change(address, { target: { value: url } });
  fireEvent.submit(address.closest("form")!);
}

it("opens with a launcher, uses its tab for a tool without browser controls, and keeps clicking the active tab open", async () => {
  mount();
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
  expect(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Back" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Memory" }));
  expect(await screen.findByText("Project memory")).toBeTruthy();
  expect(within(screen.getByRole("tabpanel")).queryByRole("button", { name: "Back" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Memory" }));
  expect(useLayout.getState().panelOpen).toBe(true);
  expect(screen.getByText("Project memory")).toBeTruthy();
});

it("adds and closes tabs, supports arrow navigation, and restores a reopened panel", async () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Memory" }));
  fireEvent.click(screen.getByRole("button", { name: "New tab" }));
  fireEvent.click(screen.getByRole("button", { name: "Terminal" }));
  expect(await screen.findByText("Shell thread:thread")).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Terminal" }), { key: "ArrowLeft" });
  expect(screen.getByText("Project memory")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close Terminal" }));
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Hide panel" }));
  act(() => useLayout.getState().setPanel(true));
  expect(screen.getByRole("tab", { name: "Memory" }).getAttribute("aria-selected")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Close Memory" }));
  expect(useLayout.getState().panelOpen).toBe(false);
  act(() => useLayout.getState().setPanel(true));
  expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
});

it("hides the panel when its last New tab page closes", () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Close New tab" }));
  expect(useLayout.getState().panelOpen).toBe(false);
  act(() => useLayout.getState().setPanel(true));
  expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
});

function deferPanelCapture(pane: Element) {
  const ready = Promise.withResolvers<void>();
  const skipTransition = vi.fn(() => ready.reject(new DOMException("Transition was skipped", "AbortError")));
  let update: StartViewTransitionOptions["update"];
  const capture = vi.fn((options: StartViewTransitionOptions) => {
    update = options.update;
    return { ready: ready.promise, skipTransition };
  });
  Object.defineProperty(pane, "startViewTransition", { value: capture });
  const finish = async () => {
    expect(capture).toHaveBeenCalledOnce();
    await act(async () => {
      await update?.();
      ready.resolve();
    });
  };
  return { finish, skipTransition, rejectReady: ready.reject };
}

it("snapshots the last tab and its page before unmounting them, and releases the still on a quick reopen", async () => {
  const { container } = mount();
  fireEvent.click(screen.getByRole("button", { name: "Memory" }));
  const memory = await screen.findByText("Project memory");
  const pane = container.querySelector(".panel-pane")!;
  const { finish, skipTransition } = deferPanelCapture(pane);
  const close = screen.getByRole("button", { name: "Close Memory" });
  fireEvent.click(close);
  fireEvent.click(close);
  expect(screen.getByRole("tab", { name: "Memory" })).toBeTruthy();
  expect(pane.contains(memory)).toBe(true);
  await finish();
  expect(useLayout.getState().panelOpen).toBe(false);
  expect(memory.isConnected).toBe(false);
  expect(skipTransition).not.toHaveBeenCalled();
  act(() => useLayout.getState().setPanel(true));
  expect(skipTransition).toHaveBeenCalledOnce();
  expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
});

it("keeps focus in the message composer when it is clicked during the last tab's capture", async () => {
  render(<ThreadTools threadId={thread.id} />);
  const { field } = mountEditor({ value: "Draft" });
  const { container } = mount();
  const { finish } = deferPanelCapture(container.querySelector(".panel-pane")!);
  const tab = screen.getByRole("tab");
  tab.focus();
  fireEvent.keyDown(tab, { key: "Delete" });
  fireEvent.click(field);
  placeCaret(field, 5);
  expect(document.activeElement).toBe(field);
  await finish();
  expect(useLayout.getState().panelOpen).toBe(false);
  expect(document.activeElement).toBe(field);
});

it("skips the closing transition when a second tab arrives during capture", async () => {
  const { container } = mount();
  const { finish, skipTransition } = deferPanelCapture(container.querySelector(".panel-pane")!);
  fireEvent.click(screen.getByRole("button", { name: "Memory" }));
  const memory = screen.getByRole("tab", { name: "Memory" });
  memory.focus();
  fireEvent.keyDown(memory, { key: "Delete" });
  fireEvent.click(screen.getByRole("button", { name: "New tab" }));
  await finish();
  expect(skipTransition).toHaveBeenCalledOnce();
  expect(useLayout.getState().panelOpen).toBe(true);
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(screen.getByRole("tab", { name: "New tab", selected: true })).toBeTruthy();
});

it.each(["Message", "closing tab"])("respects focus on the %s when a device tab arrives during the last website tab's capture", async (focused) => {
  const { field } = mountEditor({ value: "Draft" });
  const { container } = mount();
  visit("https://one.example");
  const website = await screen.findByRole("tab", { name: "one.example" });
  const { finish } = deferPanelCapture(container.querySelector(".panel-pane")!);
  website.focus();
  fireEvent.keyDown(website, { key: "Delete" });
  if (focused === "Message") {
    fireEvent.click(field);
    placeCaret(field, 5);
  }
  act(() => applyDevicePanelPush({ type: "device.panel", surface: "thread:thread", action: "open", deviceId: "phone", name: "Phone" }));
  await finish();
  await new Promise(requestAnimationFrame);
  expect(screen.getAllByRole("tab")).toEqual([screen.getByRole("tab", { name: "Phone", selected: true })]);
  expect(document.activeElement).toBe(focused === "Message" ? field : screen.getByRole("tab"));
});

it("types into the new tab's address after closing the only website tab and clicking + during capture", async () => {
  const { container } = mount();
  visit("https://one.example");
  const website = await screen.findByRole("tab", { name: "one.example" });
  const { finish } = deferPanelCapture(container.querySelector(".panel-pane")!);
  website.focus();
  fireEvent.keyDown(website, { key: "Delete" });
  const add = screen.getByRole("button", { name: "New tab" });
  add.focus();
  fireEvent.click(add);
  const address = screen.getByRole("textbox", { name: "Preview address" });
  address.focus();
  await finish();
  await new Promise(requestAnimationFrame);
  // jsdom does not insert printable keys. Send the edit to whichever control actually received the key.
  const target = document.activeElement!;
  if (fireEvent.keyDown(target, { key: "q" }) && target instanceof HTMLInputElement) fireEvent.input(target, { target: { value: "q" } });
  expect(address).toHaveProperty("value", "q");
  expect(target).toBe(address);
});

it.each(["before", "during"])("keeps focus on body if Message held focus %s the close and was then blurred", async (when) => {
  render(<ThreadTools threadId={thread.id} />);
  const { field } = mountEditor();
  const { container } = mount();
  const { finish } = deferPanelCapture(container.querySelector(".panel-pane")!);
  const tab = screen.getByRole("tab");
  if (when === "before") {
    placeCaret(field, 0);
    // Middle-click can close the tab while the composer owns keyboard focus.
    fireEvent(tab, new MouseEvent("auxclick", { button: 1, bubbles: true }));
  } else {
    tab.focus();
    fireEvent.keyDown(tab, { key: "Delete" });
    placeCaret(field, 0);
  }
  act(() => field.blur());
  await finish();
  expect(useLayout.getState().panelOpen).toBe(false);
  expect(document.activeElement).toBe(document.body);
});

it.each(["body", "composer"])("checks focus again before focusing the surviving tab when the frame finds the %s", async (destination) => {
  const { field } = mountEditor();
  mount();
  const survivor = screen.getByRole("tab");
  fireEvent.click(screen.getByRole("button", { name: "New tab" }));
  const closing = screen.getByRole("tab", { selected: true });
  closing.focus();
  fireEvent.keyDown(closing, { key: "Delete" });
  if (destination === "composer") placeCaret(field, 0);
  await new Promise(requestAnimationFrame);
  expect(document.activeElement).toBe(destination === "body" ? survivor : field);
});

it("preserves focus outside the renderer when a native view takes it during capture", async () => {
  render(<ThreadTools threadId={thread.id} />);
  const { container } = mount();
  const { finish } = deferPanelCapture(container.querySelector(".panel-pane")!);
  const tab = screen.getByRole("tab");
  tab.focus();
  fireEvent.keyDown(tab, { key: "Delete" });
  window.dispatchEvent(new FocusEvent("blur"));
  tab.blur();
  await finish();
  expect(document.activeElement).toBe(document.body);
});

it.each(["active", "background"])("restores focus from the address field only if it belongs to the %s tab being middle-clicked", async (which) => {
  mount();
  const first = screen.getByRole("tab");
  fireEvent.click(screen.getByRole("button", { name: "New tab" }));
  const active = screen.getByRole("tab", { selected: true });
  const address = screen.getByRole("textbox", { name: "Preview address" });
  address.focus();
  fireEvent(which === "active" ? active : first, new MouseEvent("auxclick", { button: 1, bubbles: true }));
  await new Promise(requestAnimationFrame);
  expect(document.activeElement).toBe(which === "active" ? first : address);
});

it.each(["switch threads and back", "reopen the panel"])("drops pending tab focus when you %s before the next frame", async (action) => {
  const view = mount();
  fireEvent.click(screen.getByRole("button", { name: "New tab" }));
  const tab = screen.getByRole("tab", { selected: true });
  tab.focus();
  fireEvent.keyDown(tab, { key: "Delete" });
  if (action === "switch threads and back") {
    view.rerender(panelFor({ ...thread, id: "other" }));
    view.rerender(panelFor(thread));
  } else {
    act(() => useLayout.getState().setPanel(false));
    act(() => useLayout.getState().setPanel(true));
  }
  await new Promise(requestAnimationFrame);
  expect(document.activeElement).toBe(document.body);
});

it.each(["switch threads", "reopen the panel"])("finishes the original close without taking over when you %s during capture", async (action) => {
  const view = mount();
  fireEvent.click(screen.getByRole("button", { name: "Memory" }));
  const { finish } = deferPanelCapture(view.container.querySelector(".panel-pane")!);
  const memory = screen.getByRole("tab", { name: "Memory" });
  memory.focus();
  fireEvent.keyDown(memory, { key: "Delete" });
  if (action === "switch threads") view.rerender(panelFor({ ...thread, id: "other" }));
  else {
    act(() => useLayout.getState().setPanel(false));
    act(() => useLayout.getState().setPanel(true));
  }
  memory.blur();
  await finish();
  expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
  expect(window.openorc.browser.close).toHaveBeenCalledExactlyOnceWith("thread:thread");
  expect(document.activeElement).toBe(document.body);
});

it("reports an unexpected error preparing the closing transition", async () => {
  const reportError = vi.fn();
  vi.stubGlobal("reportError", reportError);
  const { container } = mount();
  const { finish, rejectReady } = deferPanelCapture(container.querySelector(".panel-pane")!);
  fireEvent.click(screen.getByRole("button", { name: "Close New tab" }));
  const error = new DOMException("Capture failed", "InvalidStateError");
  rejectReady(error);
  await finish();
  expect(reportError).toHaveBeenCalledExactlyOnceWith(error);
});

it.each(["tab", "body"])("returns focus from the %s to the owning thread’s panel toggle when Delete closes its last tab", async (focused) => {
  render(
    <>
      <ThreadTools threadId="other" />
      <ThreadTools threadId={thread.id} />
    </>,
  );
  const { container } = mount();
  const { finish } = deferPanelCapture(container.querySelector(".panel-pane")!);
  const owner = screen.getByRole("button", { name: "Hide panel", pressed: true });
  const tab = screen.getByRole("tab");
  tab.focus();
  fireEvent.keyDown(tab, { key: "Delete" });
  if (focused === "body") tab.blur();
  expect(document.activeElement).toBe(focused === "body" ? document.body : tab);
  await finish();
  expect(useLayout.getState().panelOpen).toBe(false);
  expect(document.activeElement).toBe(owner);
  expect(owner.getAttribute("aria-label")).toBe("Show panel");
  fireEvent.click(owner);
  expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
});

it("opens independent website tabs and releases only the closed page", async () => {
  mount();
  visit("https://one.example");
  expect(await screen.findByText("https://one.example")).toBeTruthy();
  const firstId = screen.getByTestId("browser").getAttribute("data-id");
  fireEvent.click(screen.getByRole("button", { name: "New tab" }));
  visit("https://two.example");
  expect(await screen.findByText("https://two.example")).toBeTruthy();
  const secondId = screen.getByTestId("browser").getAttribute("data-id");
  expect(secondId).not.toBe(firstId);
  fireEvent.click(screen.getByRole("button", { name: "Close two.example" }));
  expect(window.openorc.browser.close).toHaveBeenCalledExactlyOnceWith(secondId);
  expect(screen.getByTestId("browser").getAttribute("data-id")).toBe(firstId);
});

it("restores each thread's tabs after remounting without repeating an old tool request", async () => {
  const view = mount();
  act(() => useLayout.getState().openThreadPanel(thread.id, "memory"));
  expect(await screen.findByText("Project memory")).toBeTruthy();
  view.unmount();
  const next = render(
    <QueryClientProvider client={queryClient}>
      <Panel context={{ kind: "thread", thread: { ...thread, id: "other" }, project }} />
    </QueryClientProvider>,
  );
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
  next.unmount();
  mount();
  expect(screen.getByRole("tab", { name: "Memory" })).toBeTruthy();
});
