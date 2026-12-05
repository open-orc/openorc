import { useEffect } from "react";
import { threadResolved } from "@openorc/client";
import { isSubagentThread, type RpcParams, type ThreadSummary } from "@openorc/protocol";
import { toggleDictation } from "./dictation/dictation";
import { openFilesTool } from "./files-tool";
import { useLayout } from "./layout";
import { leaveResolved } from "./leave-resolved";
import { core } from "./rpc";
import { newThread, openThread, useRouter } from "./router";
import { readProjectThreadPrefs } from "./thread-prefs";
import { useUi } from "./ui";

interface ShortcutContext {
  projectId: string | undefined;
  focusedThreadId: string | null;
  threadOrder: readonly string[];
}

type Shortcut = (context: ShortcutContext) => boolean;

const act =
  (action: (context: ShortcutContext) => void): Shortcut =>
  (context) => {
    action(context);
    return true;
  };

const togglePanel = act(({ focusedThreadId }) => {
  const layout = useLayout.getState();
  if (focusedThreadId)
    void core.call("threads.get", { id: focusedThreadId }).then((thread) => {
      if (thread && !isSubagentThread(thread)) layout.toggleThreadPanel(focusedThreadId);
    });
  else layout.setPanel(!layout.panelOpen);
});

const step = (direction: 1 | -1) =>
  act(({ focusedThreadId, threadOrder }) => {
    const at = focusedThreadId ? threadOrder.indexOf(focusedThreadId) : -1;
    const next = threadOrder[direction === 1 ? Math.min(threadOrder.length - 1, at + 1) : Math.max(0, at - 1)];
    if (next && next !== focusedThreadId) openThread(next);
  });

const numbered =
  (position: number): Shortcut =>
  () => {
    const id = useUi.getState().threadOrder[position - 1];
    if (!id) return false;
    openThread(id);
    return true;
  };

type Patch = RpcParams<"threads.update">["patch"];

const onFocusedThread =
  (patch: (thread: ThreadSummary) => Patch | Promise<Patch>): Shortcut =>
  ({ focusedThreadId }) => {
    if (!focusedThreadId) return false;
    void core.call("threads.get", { id: focusedThreadId }).then(async (thread) => {
      if (!thread) return;
      const update = await patch(thread);
      if (isSubagentThread(thread) && Object.keys(update).some((key) => key !== "seen")) return;
      const updated = await core.call("threads.update", { id: focusedThreadId, patch: update });
      // Resolved, it leaves the window as it does from the thread menu, so it leaves the list.
      if (update.archived) await leaveResolved(updated);
    });
    return true;
  };

export const shortcuts: ReadonlyMap<string, Shortcut> = new Map([
  ["n", act(({ projectId }) => newThread(projectId))],
  ["b", act(() => useLayout.getState().toggleSidebar())],
  ["j", togglePanel],
  ["[", act(() => useRouter.getState().back())],
  ["]", act(() => useRouter.getState().forward())],
  ["\\", act(() => useRouter.getState().closeOtherThreadPanes())],
  ["p", ({ focusedThreadId }) => openFilesTool(focusedThreadId)],
  ["f", act(() => useUi.getState().setPalette(true, "messages"))],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((position): [string, Shortcut] => [String(position), numbered(position)]),
  ["⇧[", step(-1)],
  ["⇧]", step(1)],
  ["⇧n", act(({ projectId }) => useUi.getState().openNewTask(projectId))],
  ["⇧f", ({ focusedThreadId }) => openFilesTool(focusedThreadId)],
  ["⇧d", toggleDictation],
  ["⇧p", onFocusedThread((thread) => ({ pinned: !thread.pinnedAt }))],
  // Resolved by its project's own rule: where quiet threads stay in the rows, an old one is resolved, not "reopened".
  ["⇧a", onFocusedThread(async (thread) => ({ archived: !threadResolved(thread, Date.now(), await readProjectThreadPrefs(thread.projectId)) }))],
  ["⇧u", onFocusedThread((thread) => ({ seen: thread.unread }))],
]);

function handleShortcut(event: KeyboardEvent, context: ShortcutContext): void {
  if (event.defaultPrevented || !(event.metaKey || event.ctrlKey)) return;
  const shortcut = shortcuts.get(`${event.shiftKey ? "⇧" : ""}${event.key.toLowerCase()}`);
  if (shortcut?.(context)) event.preventDefault();
}

export function useAppShortcuts(projectId: string | undefined): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { route } = useRouter.getState();
      handleShortcut(event, { projectId, focusedThreadId: route.view === "thread" ? route.threadId : null, threadOrder: useUi.getState().threadOrder });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [projectId]);
}
