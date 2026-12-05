import { QueryClientProvider } from "@tanstack/react-query";
import { WORKSPACE_ID, type ResolveAllPreview, type ResolveAllResult } from "@openorc/protocol";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../lib/client";
import { core } from "../lib/rpc";
import { useRouter } from "../lib/router";
import { useThreadTabs } from "../lib/thread-tabs";
import { useUi } from "../lib/ui";
import { ResolveAllDialog } from "./ResolveAllDialog";

vi.mock("../lib/rpc", () => ({ core: { call: vi.fn(), onReady: vi.fn(), onPush: () => () => {} } }));

/** The core's answers: the count, and the resolve, each as a promise a test may hold. */
const host = {
  preview: (): Promise<ResolveAllPreview> => Promise.resolve({ ids: ["a", "b", "c"], aged: [], staying: 2 }),
  resolve: (): Promise<ResolveAllResult> => Promise.resolve({ resolved: ["a", "b", "c", "under-a"], subagents: ["helper-of-a"], archivedAt: 5 }),
};

beforeEach(() => {
  // A failed count shows at once, not after the cache's retry.
  queryClient.setDefaultOptions({ queries: { retry: false } });
  vi.mocked(core.call).mockImplementation(((method: string) => {
    if (method === "threads.resolveAllPreview") return host.preview();
    if (method === "threads.resolveAll") return host.resolve();
    return Promise.resolve(null);
  }) as never);
  useRouter.setState({ route: { view: "thread", threadId: "elsewhere" }, threadIds: ["elsewhere"], history: [], future: [] });
  useThreadTabs.setState({ tabs: [], active: null, leaving: [] });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.resetAllMocks();
  useUi.getState().setResolveAll(null);
  host.preview = () => Promise.resolve({ ids: ["a", "b", "c"], aged: [], staying: 2 });
  host.resolve = () => Promise.resolve({ resolved: ["a", "b", "c", "under-a"], subagents: ["helper-of-a"], archivedAt: 5 });
});

function show(projectId = "p1", name = "Website") {
  useUi.getState().setResolveAll({ projectId, name });
  render(
    <QueryClientProvider client={queryClient}>
      <ResolveAllDialog />
    </QueryClientProvider>,
  );
}

/** A promise the test settles. */
function held<T>() {
  let settle!: (value: T) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
}

const confirm = (name: string) => screen.getByRole("button", { name });

it("counts the project's threads before it offers to resolve them", async () => {
  const count = held<ResolveAllPreview>();
  host.preview = () => count.promise;
  show();
  expect(screen.getByRole("dialog", { name: "Resolve threads in Website?" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Counting threads…");
  expect(confirm("Resolve threads").hasAttribute("disabled")).toBe(true);
  expect(core.call).toHaveBeenCalledWith("threads.resolveAllPreview", { projectId: "p1" });
  await act(async () => count.settle({ ids: ["a", "b", "c"], aged: [], staying: 2 }));
  expect(await screen.findByText("3 threads go to Resolved. Any of them can be reopened there.")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("2 that are working or waiting on you stay in the list.")).toBeTruthy();
  expect(confirm("Resolve 3 threads").hasAttribute("disabled")).toBe(false);
});

it("resolves just the threads it counted, closes, and takes the window off one that went with them", async () => {
  useRouter.setState({ route: { view: "thread", threadId: "under-a" }, threadIds: ["under-a"], history: [], future: [] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Resolve 3 threads" }));
  await waitFor(() => expect(useUi.getState().resolveAll).toBeNull());
  expect(core.call).toHaveBeenCalledWith("threads.resolveAll", { projectId: "p1", ids: ["a", "b", "c"] });
  expect(useRouter.getState().route).toEqual({ view: "newthread", projectId: "p1" });
});

it("takes the window off a helper of a thread that went, which goes with its conversation", async () => {
  useRouter.setState({ route: { view: "thread", threadId: "helper-of-a" }, threadIds: ["helper-of-a"], history: [], future: [] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Resolve 3 threads" }));
  await waitFor(() => expect(useUi.getState().resolveAll).toBeNull());
  expect(useRouter.getState().route).toEqual({ view: "newthread", projectId: "p1" });
});

it("closes just the pane of one that went in a split, and leaves an open thread that did not go where it is", async () => {
  useRouter.setState({ route: { view: "thread", threadId: "b" }, threadIds: ["b", "elsewhere"], history: [], future: [] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Resolve 3 threads" }));
  await waitFor(() => expect(useUi.getState().resolveAll).toBeNull());
  expect(useRouter.getState()).toMatchObject({ route: { view: "thread", threadId: "elsewhere" }, threadIds: ["elsewhere"] });
});

it("says one thread in the singular", async () => {
  host.preview = () => Promise.resolve({ ids: ["a"], aged: [], staying: 1 });
  show();
  expect(await screen.findByText("1 thread goes to Resolved. It can be reopened there.")).toBeTruthy();
  expect(screen.getByText("1 that is working or waiting on you stays in the list.")).toBeTruthy();
  expect(confirm("Resolve 1 thread")).toBeTruthy();
});

it("says there is nothing to resolve and offers only Close when every thread stays", async () => {
  host.preview = () => Promise.resolve({ ids: [], aged: [], staying: 2 });
  show(WORKSPACE_ID, "No project");
  expect(await screen.findByText("There is nothing here to resolve.")).toBeTruthy();
  expect(screen.getByText("2 that are working or waiting on you stay in the list.")).toBeTruthy();
  expect(screen.getByRole("dialog", { name: "Resolve threads in No project?" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Resolve/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  fireEvent.click(screen.getByText("Close", { selector: "button" }));
  expect(useUi.getState().resolveAll).toBeNull();
  expect(core.call).not.toHaveBeenCalledWith("threads.resolveAll", expect.anything());
});

it("keeps the dialog open with the core's words when it refuses, and sends one resolve for presses while it is on its way", async () => {
  const answer = held<ResolveAllResult>();
  host.resolve = () => answer.promise;
  show();
  const button = await screen.findByRole("button", { name: "Resolve 3 threads" });
  // Both presses land before the dialog draws again, as a quick double click can.
  act(() => {
    button.click();
    button.click();
  });
  await act(async () => answer.fail(new Error("That project is no longer on this Mac.")));
  expect((await screen.findByRole("alert")).textContent).toBe("That project is no longer on this Mac.");
  expect(vi.mocked(core.call).mock.calls.filter(([method]) => method === "threads.resolveAll")).toHaveLength(1);
  expect(useUi.getState().resolveAll).toEqual({ projectId: "p1", name: "Website" });
  expect(useRouter.getState().route).toEqual({ view: "thread", threadId: "elsewhere" });
});

it("says why it could not count, with nothing to confirm", async () => {
  host.preview = () => Promise.reject(new Error("OpenOrc stopped before answering."));
  show();
  expect((await screen.findByRole("alert")).textContent).toBe("OpenOrc stopped before answering.");
  expect(confirm("Resolve threads").hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(useUi.getState().resolveAll).toBeNull();
});

it("counts again when it opens again, and offers nothing to confirm until the new count comes", async () => {
  show();
  expect(await screen.findByText("3 threads go to Resolved. Any of them can be reopened there.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  // Since it closed, two of them started working and another went quiet.
  const count = held<ResolveAllPreview>();
  host.preview = () => count.promise;
  act(() => useUi.getState().setResolveAll({ projectId: "p1", name: "Website" }));
  expect(screen.getByRole("status").textContent).toBe("Counting threads…");
  expect(screen.queryByText(/threads? goes? to Resolved/)).toBeNull();
  expect(confirm("Resolve threads").hasAttribute("disabled")).toBe(true);
  await act(async () => count.settle({ ids: ["a", "d"], aged: [], staying: 4 }));
  fireEvent.click(await screen.findByRole("button", { name: "Resolve 2 threads" }));
  await waitFor(() => expect(useUi.getState().resolveAll).toBeNull());
  expect(core.call).toHaveBeenCalledWith("threads.resolveAll", { projectId: "p1", ids: ["a", "d"] });
});

it("counts only the rows the person sees, and sends the older ones Resolved holds by their age with them", async () => {
  host.preview = () => Promise.resolve({ ids: ["a"], aged: ["old-1", "old-2"], staying: 0 });
  show();
  expect(await screen.findByText("1 thread goes to Resolved. It can be reopened there.")).toBeTruthy();
  expect(screen.getByText("2 older ones already in Resolved by their age are kept there.")).toBeTruthy();
  fireEvent.click(confirm("Resolve 1 thread"));
  await waitFor(() => expect(useUi.getState().resolveAll).toBeNull());
  expect(core.call).toHaveBeenCalledWith("threads.resolveAll", { projectId: "p1", ids: ["a", "old-1", "old-2"] });
});

it("says one older one in the singular, and offers nothing for older ones alone", async () => {
  host.preview = () => Promise.resolve({ ids: ["a"], aged: ["old"], staying: 0 });
  show();
  expect(await screen.findByText("1 older one already in Resolved by its age is kept there.")).toBeTruthy();
  cleanup();
  queryClient.clear();
  host.preview = () => Promise.resolve({ ids: [], aged: ["old"], staying: 0 });
  show();
  expect(await screen.findByText("There is nothing here to resolve.")).toBeTruthy();
  expect(screen.queryByText(/older one/)).toBeNull();
  expect(screen.queryByRole("button", { name: /^Resolve/ })).toBeNull();
});

it("says the project's threads on OpenOrc Cloud stay in the list, as only this Mac's are resolved", async () => {
  host.preview = () => Promise.resolve({ ids: ["a", "b"], aged: [], staying: 0, cloud: 3 });
  show();
  expect(await screen.findByText("2 threads go to Resolved. Any of them can be reopened there.")).toBeTruthy();
  expect(screen.getByText("3 on OpenOrc Cloud stay in the list.")).toBeTruthy();
  cleanup();
  queryClient.clear();
  host.preview = () => Promise.resolve({ ids: [], aged: [], staying: 0, cloud: 1 });
  show();
  expect(await screen.findByText("There is nothing on this Mac to resolve.")).toBeTruthy();
  expect(screen.getByText("1 on OpenOrc Cloud stays in the list.")).toBeTruthy();
  expect(screen.getByText("Close", { selector: "button" })).toBeTruthy();
});
