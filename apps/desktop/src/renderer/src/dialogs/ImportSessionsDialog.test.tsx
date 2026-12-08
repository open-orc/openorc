import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectSettings } from "@openorc/protocol";
import { queryClient } from "../lib/client";
import { useLayout } from "../lib/layout";
import { core } from "../lib/rpc";
import { ImportSessionsDialog } from "./ImportSessionsDialog";

vi.mock("../lib/rpc", () => ({ core: { call: vi.fn(), onReady: vi.fn(), onPush: () => () => {} } }));

const old = Date.now() - 30 * 86_400_000;
const session = (path: string, title: string) => ({ agent: "claude", path, title, messages: 4, startedAt: old, threadId: null });
const imported = (id: string) => ({ id, projectId: "p1", parentThreadId: null, pinnedAt: null, snoozedUntil: null, archivedAt: null, activity: "idle", lastActivityAt: old });

/** Imports two old sessions into a project with these settings. */
async function importOld(settings: Partial<ProjectSettings>) {
  const answers: Record<string, unknown> = {
    "projects.list": [{ id: "p1", name: "example-project", rootPath: "/projects/example", settings }],
    "threads.importable": [session("/a.jsonl", "First session"), session("/b.jsonl", "Second session")],
    "threads.import": [imported("t1"), imported("t2")],
  };
  vi.mocked(core.call).mockImplementation(async (method: string) => (answers[method] ?? null) as never);
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <ImportSessionsDialog open projectId="p1" onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Select all" }));
  fireEvent.click(screen.getByRole("button", { name: "Import 2" }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
}

beforeEach(() => useLayout.setState({ collapsed: [] }));
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.resetAllMocks();
});

it("opens the project's Resolved for old sessions it files there", async () => {
  await importOld({});
  expect(useLayout.getState().collapsed).toContain("resolved-open:p1");
});

it("leaves Resolved folded where the project keeps old threads in its rows", async () => {
  await importOld({ autoResolve: false });
  expect(useLayout.getState().collapsed).not.toContain("resolved-open:p1");
});
