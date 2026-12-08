import type { ThreadSummary } from "@openorc/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("../lib/client", async (original) => ({
  ...(await original<object>()),
  useRun: () => undefined,
  useRpc: () => ({ isSuccess: false, data: undefined }),
  useRpcMutation: () => ({ mutate, isPending: false, error: null }),
}));
vi.mock("../lib/rpc", () => ({ core: { call: vi.fn(), onPush: () => () => {} } }));
vi.mock("../lib/browser-preview", () => ({ CoversPreview: () => null }));
vi.mock("../lib/thread-mutations", () => ({ useThreadMutationPending: () => false }));
vi.mock("../lib/orclings", () => ({ useOrclings: () => [], orclingHome: () => null }));

import { ThreadRow } from "./ThreadLibraryRow";

const thread = {
  id: "t1",
  title: "Original title",
  projectId: "p1",
  agent: "codex",
  activity: "idle",
  unread: false,
  workspaceMode: "current",
  branch: "main",
  worktreePath: null,
  session: { status: "idle", message: null },
  pinnedAt: null,
  snoozedUntil: null,
  archivedAt: null,
  createdAt: 0,
  lastActivityAt: 0,
  parentThreadId: null,
  parentRelation: null,
  queued: [],
} as unknown as ThreadSummary;

afterEach(() => {
  cleanup();
  mutate.mockClear();
});

async function rename(name: string | RegExp = thread.title): Promise<HTMLInputElement> {
  fireEvent.contextMenu(screen.getByRole("button", { name }));
  const item = await screen.findByRole("menuitem", { name: "Rename" });
  // As a pointer does on its way to the item: the menu highlights and focuses what it is over before the press.
  fireEvent.mouseMove(item);
  fireEvent.click(item);
  return screen.findByRole<HTMLInputElement>("textbox", { name: "Thread title" });
}

it("renames a thread in its sidebar row from the right-click menu", async () => {
  render(<ThreadRow thread={thread} active={false} />);
  const input = await rename();
  expect(input.value).toBe("Original title");
  expect(document.activeElement).toBe(input);
  // The field stands in a row that is no button, so typing a space or pressing the row opens nothing.
  expect(input.closest("button")).toBeNull();
  fireEvent.change(input, { target: { value: "  New title  " } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(mutate).toHaveBeenCalledExactlyOnceWith({ id: "t1", patch: { title: "New title" } });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Original title" }));
});

it("drops the edit on Escape and offers no Rename on a subagent's row", async () => {
  const { unmount } = render(<ThreadRow thread={thread} active={false} />);
  const input = await rename();
  fireEvent.change(input, { target: { value: "Discard this" } });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(mutate).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Original title" }));
  unmount();

  const subagent = {
    ...thread,
    parentThreadId: "parent",
    parentRelation: "subagent",
    subagent: { status: "completed", agentType: "reviewer", toolCallId: null, startedAt: 0, endedAt: 1, stoppable: false },
  } as unknown as ThreadSummary;
  render(<ThreadRow thread={subagent} active={false} />);
  fireEvent.contextMenu(screen.getByText("Original title"));
  await screen.findByRole("menuitem", { name: "Delete" });
  expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
});

it("saves on blur and leaves focus on the next control", async () => {
  render(
    <>
      <ThreadRow thread={thread} active={false} />
      <button>Elsewhere</button>
    </>,
  );
  const input = await rename();
  fireEvent.change(input, { target: { value: "Edited title" } });
  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  act(() => elsewhere.focus());
  expect(mutate).toHaveBeenCalledExactlyOnceWith({ id: "t1", patch: { title: "Edited title" } });
  expect(document.activeElement).toBe(elsewhere);
});

it.each([true, false])("saves only a changed draft when another window pins the thread (edited: %s)", async (edited) => {
  const row = (title: string, pinnedAt: number | null) => (
    <StrictMode>
      <section key={pinnedAt ? "Pinned" : "Project"}>
        <ThreadRow thread={{ ...thread, title, pinnedAt }} active={false} />
      </section>
    </StrictMode>
  );
  const { rerender } = render(row("Slack: Review\r\nbudget", null));
  const input = await rename(/Slack: Review/);
  expect(input.value).toBe("Slack: Reviewbudget");
  if (edited) fireEvent.change(input, { target: { value: "  Half typed name  " } });
  rerender(row("Title from another window", null));
  expect(mutate).not.toHaveBeenCalled();
  rerender(row("Title from another window", 1));
  if (edited) expect(mutate).toHaveBeenCalledExactlyOnceWith({ id: "t1", patch: { title: "Half typed name" } });
  else expect(mutate).not.toHaveBeenCalled();
});
