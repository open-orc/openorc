import type { RpcParams, RpcResults } from "@openorc/protocol";
import { afterEach, expect, it, vi } from "vitest";
import { createOutbox, type Outgoing, type OutboxStore } from "./outbox.js";
import { createThreadStarts, type StartLine } from "./thread-starts.js";

afterEach(() => vi.useRealTimers());

const params: RpcParams<"threads.start"> = { projectId: "p1", agent: "codex", model: "fixture", mode: "act", permissionMode: "autonomous", workspaceMode: "current", prompt: "Fix the flaky test" };
const choice = { agent: "codex" as const, model: "fixture", effort: null, fastMode: false };

/** A Mac whose answers to a start the test gives, and which holds a thread only when the test says so. */
function mac() {
  const sent: RpcParams<"threads.start">[] = [];
  const answers: { resolve(): void; reject(error: Error): void }[] = [];
  // What the line was asked, in order: each start sent, and each thread whose reads were dropped.
  const asked: string[] = [];
  let holds = false;
  const line: StartLine = {
    launch: (start) =>
      new Promise<RpcResults["threads.start"]>((resolve, reject) => {
        sent.push(start);
        asked.push(`start ${start.id}`);
        answers.push({ resolve: () => resolve({ thread: { id: start.id } } as RpcResults["threads.start"]), reject });
      }),
    exists: async () => holds,
    forget: (threadId) => void asked.push(`forget ${threadId}`),
  };
  return { line, sent, asked, answer: () => answers.at(-1)!, hold: () => (holds = true) };
}

/** Where an app keeps a conversation's messages that did not go, which says what it holds and when it changed. */
function shelf() {
  const rows = new Map<string, Outgoing<string>[]>();
  const watching = new Set<() => void>();
  const without = (key: string, id: string) => (rows.get(key) ?? []).filter((each) => each.id !== id);
  const store: OutboxStore<string> = {
    read: (key) => rows.get(key) ?? [],
    put: (key, message) => void rows.set(key, [...without(key, message.id), message]),
    remove: (key, id) => void rows.set(key, without(key, id)),
    subscribe(_key, change) {
      watching.add(change);
      return () => void watching.delete(change);
    },
  };
  return { store, changed: () => watching.forEach((change) => change()) };
}

/** The key a device gives a thread's conversation in its outbox. */
const keyOf = (threadId: string) => `conversation.${threadId}`;

/** A start, with the thread's composer open on it as the thread view opens one, serving its other messages. */
function setup(store?: OutboxStore<string>) {
  let next = 0;
  const outbox = createOutbox<string>(store);
  const starts = createThreadStarts(outbox, () => `id-${++next}`, keyOf);
  const line = mac();
  const giveBack = vi.fn();
  const reopen = vi.fn();
  const id = starts.start({ params, choice, draft: "the composer's words", line: line.line, giveBack, reopen });
  const key = keyOf(id);
  const composer = { retry: vi.fn(), edit: vi.fn() };
  outbox.serve(key, composer);
  const messageId = outbox.read(key)[0]!.id;
  return { outbox, starts, line, id, key, messageId, giveBack, reopen, composer };
}

it("shows the thread and its message at once, under the ids the Mac records them by, until the Mac holds it", async () => {
  vi.useFakeTimers();
  const { outbox, starts, line, id, key } = setup();
  expect(starts.read(id)?.thread, "at work from the start, as the Mac holds it once started").toMatchObject({
    id,
    projectId: "p1",
    title: "Fix the flaky test",
    agent: "codex",
    model: "fixture",
    activity: "running",
  });
  const [message] = outbox.read(key);
  expect(message?.text).toBe("Fix the flaky test");
  expect(message?.landedAt ?? message?.error, "on its way").toBeUndefined();
  expect(line.sent).toEqual([{ ...params, id, messageId: message!.id }]);

  line.answer().resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(outbox.read(key)[0]?.landedAt).toEqual(expect.any(Number));
  await vi.advanceTimersByTimeAsync(2000);
  expect(starts.read(id)).toBeNull();
  expect(outbox.read(key)).toEqual([]);
});

it("keeps a refused start's message with why, and its Retry starts it again under the same ids", async () => {
  const { outbox, starts, line, id, key, messageId, composer } = setup();
  line.answer().reject(new Error("Codex is not signed in."));
  await vi.waitFor(() => expect(starts.read(id)?.failed).toBe("Codex is not signed in."));
  expect(outbox.read(key)[0]).toMatchObject({ error: "Codex is not signed in.", failedAt: expect.any(Number) });
  expect(starts.read(id)?.thread.activity, "nothing runs in a thread the Mac refused").toBe("idle");

  const retriedAt = Date.now() + 60_000;
  vi.spyOn(Date, "now").mockReturnValue(retriedAt);
  outbox.retry(key, messageId);
  vi.restoreAllMocks();
  expect(composer.retry, "the start's, not the composer's").not.toHaveBeenCalled();
  expect(outbox.read(key)[0]?.at, "sent again now, so its turn counts from the retry").toBe(retriedAt);
  expect(starts.read(id)?.failed).toBeUndefined();
  expect(starts.read(id)?.thread.activity).toBe("running");
  expect(outbox.read(key)[0]).not.toHaveProperty("error");
  expect(outbox.read(key)[0]).not.toHaveProperty("failedAt");
  expect(line.asked, "what was read of it while refused is dropped before it goes again").toEqual([`start ${id}`, `forget ${id}`, `start ${id}`]);
  expect(line.sent[1]).toEqual(line.sent[0]);
});

it("gives a refused start back to New thread on Edit, with what the composer held", async () => {
  const { outbox, starts, line, id, key, messageId, giveBack, reopen, composer } = setup();
  line.answer().reject(new Error("No such project."));
  await vi.waitFor(() => expect(starts.read(id)?.failed).toBeDefined());
  outbox.edit(key, messageId);
  expect(composer.edit).not.toHaveBeenCalled();
  const taken = { threadId: id, projectId: "p1", draft: "the composer's words" };
  expect(giveBack).toHaveBeenCalledWith(taken);
  expect(reopen).toHaveBeenCalledWith(taken);
  expect(starts.read(id)).toBeNull();
  expect(outbox.read(key)).toEqual([]);
});

it("gives a refused start back to New thread once the last screen showing it closes, as nothing reaches its Edit then", async () => {
  const { outbox, starts, line, id, key, giveBack, reopen } = setup();
  const closeView = starts.subscribe(id, () => undefined);
  const closeTab = starts.subscribe(id, () => undefined);
  line.answer().reject(new Error("No such project."));
  await vi.waitFor(() => expect(starts.read(id)?.failed).toBeDefined());
  closeView();
  expect(starts.read(id)?.failed, "still shown by the other").toBeDefined();
  expect(giveBack).not.toHaveBeenCalled();

  closeTab();
  expect(giveBack).toHaveBeenCalledWith({ threadId: id, projectId: "p1", draft: "the composer's words" });
  expect(reopen, "New thread is not opened over wherever the person went").not.toHaveBeenCalled();
  expect(starts.read(id)).toBeNull();
  expect(outbox.read(key)).toEqual([]);
});

it("gives back a start the Mac refuses after its screen closed, and keeps one whose screen opened again", async () => {
  const left = setup();
  left.starts.subscribe(left.id, () => undefined)();
  expect(left.giveBack, "on its way: the Mac may still take it").not.toHaveBeenCalled();
  left.line.answer().reject(new Error("The connection dropped."));
  await vi.waitFor(() => expect(left.giveBack).toHaveBeenCalledWith({ threadId: left.id, projectId: "p1", draft: "the composer's words" }));
  expect(left.starts.read(left.id)).toBeNull();
  expect(left.outbox.read(left.key)).toEqual([]);

  const back = setup();
  back.starts.subscribe(back.id, () => undefined)();
  back.starts.subscribe(back.id, () => undefined);
  back.line.answer().reject(new Error("The connection dropped."));
  await vi.waitFor(() => expect(back.starts.read(back.id)?.failed).toBe("The connection dropped."));
  expect(back.giveBack).not.toHaveBeenCalled();
});

it("counts a start as taken when the Mac holds the thread though its answer said otherwise", async () => {
  const { outbox, starts, line, id, key, messageId, reopen } = setup();
  line.hold();
  line.answer().reject(new Error("The connection dropped."));
  await vi.waitFor(() => expect(outbox.read(key)[0]?.landedAt).toEqual(expect.any(Number)));
  expect(starts.read(id)?.failed).toBeUndefined();
  outbox.edit(key, messageId);
  expect(reopen, "nothing to take back").not.toHaveBeenCalled();
});

it("holds a start's message apart from the app's store, through each read of it, with Retry still the start's", async () => {
  const kept = shelf();
  const { outbox, line, key, messageId } = setup(kept.store);
  // A composer open on the thread asks the Mac after messages some other window left on their way. This one is not one.
  const accepted = vi.fn(async () => false);
  const stop = outbox.watchPending(key, accepted);
  kept.changed();
  expect(outbox.read(key).map((message) => message.id)).toEqual([messageId]);
  expect(accepted).not.toHaveBeenCalled();

  line.answer().reject(new Error("Codex is not signed in."));
  await vi.waitFor(() => expect(outbox.read(key)[0]?.error).toBe("Codex is not signed in."));
  kept.changed();
  expect(outbox.read(key)[0]?.error, "still shown where it failed").toBe("Codex is not signed in.");

  outbox.retry(key, messageId);
  expect(outbox.read(key)[0]).not.toHaveProperty("error");
  expect(line.sent).toHaveLength(2);
  expect(accepted).not.toHaveBeenCalled();
  expect(kept.store.read(key), "never saved: only its start can send it again").toEqual([]);
  stop();
});
