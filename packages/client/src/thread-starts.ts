import { useCallback, useSyncExternalStore } from "react";
import { titleFromPrompt, type RpcParams, type RpcResults, type ThreadSummary } from "@openorc/protocol";
import type { ModelChoice } from "./model-picker-selection.js";
import type { Outbox } from "./outbox.js";

type StartParams = RpcParams<"threads.start">;

/**
 * How this device starts a thread on the Mac, asks after a failed start whether the Mac holds the thread anyway, and
 * drops what its screens read of a thread the Mac refused, so a start sent again reads it afresh.
 */
export interface StartLine {
  launch(params: StartParams): Promise<RpcResults["threads.start"]>;
  exists(threadId: string): Promise<boolean>;
  forget(threadId: string): void;
}

/** A thread this device is starting, as it shows until the Mac's own copy takes its place. */
export interface ThreadStart {
  thread: ThreadSummary;
  /** Why the Mac did not take it. Its message shows with Retry and Edit until it goes or goes back to New thread. */
  failed?: string;
}

/** What a start the Mac refused gives back: its thread, its project, and what the composer held. */
export interface TakenBack<D> {
  threadId: string;
  projectId: string;
  draft: D;
}

interface StartInput<D> {
  params: StartParams;
  choice: ModelChoice;
  draft: D;
  line: StartLine;
  /** Puts what a refused start took back into New thread's draft. */
  giveBack(taken: TakenBack<D>): void;
  /** Opens New thread on what Edit gave back. */
  reopen(taken: TakenBack<D>): void;
}

interface Started<D> {
  shown: ThreadStart;
  /** Where the thread's conversation keeps its messages on their way. */
  key: string;
  params: StartParams & { id: string; messageId: string };
  input: StartInput<D>;
}

export interface ThreadStarts<D> {
  /**
   * Shows a new thread and its first message at once, under ids made here that the Mac records them by, and starts it.
   * Retry and Edit on that message are the start's: Retry starts it again, Edit takes it back to New thread. Returns
   * the thread's id.
   */
  start(input: StartInput<D>): string;
  read(threadId: string): ThreadStart | null;
  subscribe(threadId: string, listener: () => void): () => void;
}

/** How long a start the Mac took stays shown from here, while the screens read the Mac's own copy. */
const SETTLE_MS = 2000;

/**
 * The threads this device is starting, kept apart from any screen. The thread opens the moment it is started: its first
 * message waits in the outbox like any message on its way, under the key `keyOf` gives its conversation, and the thread
 * shows from what was sent until the Mac holds it. A start the Mac refuses keeps its message with Retry and Edit; one
 * that failed once the Mac held the thread shows there, as the Mac recorded it. Retry and Edit last as long as a screen
 * shows the thread: a start refused with none left gives what it took back to New thread's draft.
 */
export function createThreadStarts<D>(outbox: Outbox<D>, newId: () => string, keyOf: (threadId: string) => string): ThreadStarts<D> {
  const started = new Map<string, Started<D>>();
  const listeners = new Map<string, Set<() => void>>();
  // The starts a screen has shown. One is out of reach once every screen that showed it has closed, not before any has.
  const opened = new Set<string>();
  const write = (threadId: string, next: Started<D> | null) => {
    if (next) started.set(threadId, next);
    else {
      started.delete(threadId);
      opened.delete(threadId);
    }
    listeners.get(threadId)?.forEach((listener) => listener());
  };
  /** Ends a refused start: its message leaves the thread, and what it took goes back into New thread's draft. */
  const giveBack = (start: Started<D>): TakenBack<D> => {
    const taken = { threadId: start.params.id, projectId: start.params.projectId, draft: start.input.draft };
    outbox.remove(start.key, start.params.messageId);
    write(start.params.id, null);
    start.input.giveBack(taken);
    return taken;
  };
  const landed = ({ key, params }: Started<D>) => {
    outbox.change(key, params.messageId, (shown) => ({ ...shown, landedAt: Date.now() }));
    setTimeout(() => {
      outbox.remove(key, params.messageId);
      write(params.id, null);
    }, SETTLE_MS);
  };
  const deliver = async (threadId: string) => {
    const start = started.get(threadId);
    if (!start) return;
    try {
      await start.input.line.launch(start.params);
      landed(start);
    } catch (error) {
      // After a lost answer, or a failure once the Mac made the thread, the thread is the Mac's, with what happened.
      if (await start.input.line.exists(threadId).catch(() => false)) return landed(start);
      // Refused after its screens closed: nobody can reach Retry or Edit, so its words go back now.
      if (opened.has(threadId) && !listeners.has(threadId)) return void giveBack(start);
      const failed = error instanceof Error ? error.message : "The thread couldn’t start.";
      outbox.change(start.key, start.params.messageId, (shown) => ({ ...shown, error: failed, failedAt: Date.now() }));
      write(threadId, { ...start, shown: shownAs(start.shown.thread, failed) });
    }
  };
  const retry = (threadId: string) => {
    const start = started.get(threadId);
    if (!start?.shown.failed) return;
    // Sent again now, as the Mac will record it: the turn it starts counts from here.
    outbox.change(start.key, start.params.messageId, ({ error: _error, failedAt: _failedAt, ...shown }) => ({ ...shown, at: Date.now() }));
    write(threadId, { ...start, shown: shownAs(start.shown.thread) });
    start.input.line.forget(threadId);
    void deliver(threadId);
  };
  const edit = (threadId: string) => {
    const start = started.get(threadId);
    if (start?.shown.failed) start.input.reopen(giveBack(start));
  };
  return {
    start(input) {
      const { params, choice, draft } = input;
      const at = Date.now();
      const sent = { ...params, id: newId(), messageId: `user-${newId()}` };
      const key = keyOf(sent.id);
      write(sent.id, { shown: shownAs(startingThread(sent, choice, at)), key, params: sent, input });
      outbox.add(
        key,
        {
          id: sent.messageId,
          text: sent.prompt,
          attachments: sent.attachments ?? [],
          at,
          place: "conversation",
          now: false,
          message: { text: sent.prompt, attachments: sent.attachments ?? [] },
          task: undefined,
          draft,
          own: { retry: () => retry(sent.id), edit: () => edit(sent.id) },
        },
        () => deliver(sent.id),
      );
      return sent.id;
    },
    read: (threadId) => started.get(threadId)?.shown ?? null,
    subscribe(threadId, listener) {
      const group = listeners.get(threadId) ?? new Set();
      group.add(listener);
      listeners.set(threadId, group);
      if (started.has(threadId)) opened.add(threadId);
      return () => {
        group.delete(listener);
        if (group.size) return;
        listeners.delete(threadId);
        // The last screen showing a refused start closed, and Retry and Edit with it.
        const start = started.get(threadId);
        if (start?.shown.failed) giveBack(start);
      };
    },
  };
}

/** A thread this device is starting, as it changes; null once the Mac holds it, or for any other thread. */
export function useThreadStart<D>(starts: ThreadStarts<D>, threadId: string): ThreadStart | null {
  const subscribe = useCallback((listener: () => void) => starts.subscribe(threadId, listener), [starts, threadId]);
  return useSyncExternalStore(subscribe, () => starts.read(threadId));
}

/** Why the composer of a thread whose start the Mac refused sends nothing: the Mac holds no thread to take it. */
export function startSendBlock(start: ThreadStart | null): string | null {
  return start?.failed ? "This thread didn’t start. Retry or edit its first message." : null;
}

/**
 * A start as it shows: on its way, its first turn under way, as the Mac holds the thread once started; refused, with
 * nothing running.
 */
function shownAs(thread: ThreadSummary, failed?: string): ThreadStart {
  if (failed === undefined) return { thread: { ...thread, activity: "running" } };
  return { thread: { ...thread, activity: "idle" }, failed };
}

/** A thread as its start describes it, named as the Mac names it. */
function startingThread(params: StartParams & { id: string }, choice: ModelChoice, at: number): ThreadSummary {
  const orcling = params.executionTarget?.kind === "orcling" ? params.executionTarget.orclingId : null;
  return {
    id: params.id,
    projectId: params.projectId,
    title: params.title?.trim() || titleFromPrompt(params.prompt),
    agent: choice.agent,
    model: choice.model,
    effort: choice.effort,
    fastMode: Boolean(choice.fastMode),
    mode: params.mode,
    permissionMode: params.permissionMode,
    workspaceMode: params.workspaceMode ?? "current",
    claudeAccountId: params.claudeAccountId ?? null,
    workingDirectory: params.workingDirectory ?? null,
    orclingId: orcling,
    branch: null,
    worktreePath: null,
    baseSha: null,
    baseBranch: null,
    pinnedAt: null,
    seenAt: at,
    doneAt: null,
    snoozedUntil: null,
    prUrl: null,
    prState: null,
    forkedFromId: null,
    forkedAtRunId: null,
    draft: null,
    importedFrom: null,
    createdAt: at,
    updatedAt: at,
    lastActivityAt: at,
    archivedAt: null,
    hasStarted: true,
    activity: "running",
    unread: false,
    session: { status: "idle", message: null },
    context: null,
    queued: [],
    lastAgentEventAt: null,
    taskCount: 0,
    openTaskCount: 0,
  };
}
