// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import type { QueuedMessage } from "@openorc/protocol";
import { afterEach, expect, it, vi } from "vitest";
import type { OutgoingMessage, SubmitPlan, SubmitRequest } from "./conversation-submit.js";
import { createOutbox, queuedWithOutgoing, useOutbox, useOutgoing, withOutgoing } from "./outbox.js";
import { emptyRun, type Block, type RunTranscript } from "./transcript.js";

afterEach(cleanup);

const request: Omit<SubmitRequest, "now"> = {
  target: { kind: "thread", threadId: "home" },
  working: false,
  live: true,
  activeRun: { id: "run-1", agent: "codex", mode: "act", permissionMode: "autonomous" },
  agentsUsed: ["codex"],
  choice: { agent: "codex", model: "fixture", effort: null, fastMode: false },
  mode: "act",
  permission: "autonomous",
  permissionReady: true,
  compacting: false,
  waitForSave: async () => undefined,
};

type Call = { request: SubmitRequest; message: OutgoingMessage; reply: { resolve(kind: SubmitPlan["kind"]): void; reject(error: Error): void } };

function setup(queued: QueuedMessage[] = []) {
  const calls: Call[] = [];
  const outbox = createOutbox<string>();
  const giveBack = vi.fn();
  const submitter = {
    submit: (sent: SubmitRequest, message: OutgoingMessage) => new Promise<SubmitPlan["kind"]>((resolve, reject) => calls.push({ request: sent, message, reply: { resolve, reject } })),
  };
  let ids = 0;
  const hook = renderHook(
    ({ current, run }: { current: Omit<SubmitRequest, "now">; run: RunTranscript | null }) => {
      const { send } = useOutbox(outbox, { key: "home", submitter, request: current, queued, newId: () => `id-${++ids}`, giveBack });
      const outgoing = useOutgoing(outbox, "home");
      return { send, shown: withOutgoing(run, outgoing), queue: queuedWithOutgoing(queued, outgoing) };
    },
    { initialProps: { current: request, run: null as RunTranscript | null } },
  );
  return { calls, outbox, giveBack, hook };
}

const recorded = (id: string, text: string): RunTranscript => {
  const block: Block = { id, kind: "message", role: "user", text, streaming: false, at: 1 };
  return { ...emptyRun("run-1"), blocks: [block], blockIndex: new Map([[id, 0]]) };
};

it("shows a message at once under the id the Mac records it with, which the recorded copy takes over", async () => {
  const { calls, hook } = setup();
  act(() => hook.result.current.send({ ...request, now: true }, { text: "hey", attachments: [] }, "hey"));
  expect(hook.result.current.shown!.blocks).toMatchObject([{ id: "user-id-1", role: "user", text: "hey", pending: true }]);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]!.message.messageId).toBe("user-id-1");

  hook.rerender({ current: request, run: recorded("user-id-1", "hey") });
  expect(hook.result.current.shown!.blocks).toEqual([expect.not.objectContaining({ pending: true })]);
});

it("keeps a message that did not go where it shows, sends it again under the same id on Retry, and gives it back on Edit", async () => {
  const { calls, outbox, giveBack, hook } = setup();
  act(() => hook.result.current.send({ ...request, now: true }, { text: "see this", attachments: [] }, "draft words"));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.reply.reject(new Error("offline")));
  expect(hook.result.current.shown!.blocks).toMatchObject([{ text: "see this", failed: "offline" }]);
  expect(giveBack).not.toHaveBeenCalled();

  act(() => outbox.retry("home", "user-id-1"));
  expect(hook.result.current.shown!.blocks[0]).not.toHaveProperty("failed");
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]!.message.messageId).toBe("user-id-1");
  await act(async () => calls[1]!.reply.reject(new Error("still offline")));

  act(() => outbox.edit("home", "user-id-1"));
  expect(giveBack).toHaveBeenCalledWith("draft words", null);
  expect(hook.result.current.shown).toBeNull();
});

it("throws a send that cannot be planned before anything shows", () => {
  const { hook } = setup();
  expect(() => hook.result.current.send({ ...request, choice: null, now: false }, { text: "hey", attachments: [] }, "hey")).toThrow("Choose a model first.");
  expect(hook.result.current.shown).toBeNull();
});

it("shows a message that waits for the running turn in the queue until the Mac's queue holds it, and gives it back if it can't join", async () => {
  const before: QueuedMessage = { id: "earlier", text: "first", attachments: [], queuedAt: 1 };
  const { calls, giveBack, hook } = setup([before]);
  const working = { ...request, working: true };
  hook.rerender({ current: working, run: null });
  act(() => hook.result.current.send({ ...working, now: false }, { text: "after this", attachments: [] }, "after this"));
  expect(hook.result.current.shown).toBeNull();
  expect(hook.result.current.queue.map((entry) => entry.text)).toEqual(["first", "after this"]);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.reply.reject(new Error("Queue is full")));
  expect(hook.result.current.queue.map((entry) => entry.text)).toEqual(["first"]);
  expect(giveBack).toHaveBeenCalledWith("after this", "Queue is full");
});

it("records a cloud message under its own request id, and a task's send keeps the task it was sent with", async () => {
  const { calls, hook } = setup();
  const task = { context: { id: "task-1", ifRevision: 4 }, requestId: "task-request" };
  act(() => hook.result.current.send({ ...request, task, now: false }, { text: "my task", attachments: [] }, "my task"));
  hook.rerender({ current: { ...request, task: { context: { id: "task-2", ifRevision: 1 }, requestId: "next" } }, run: null });
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]!.request.task).toEqual(task);
  expect(hook.result.current.shown!.blocks[0]!.id).toBe("task-request");

  await act(async () => calls[0]!.reply.resolve("continue"));
  act(() => hook.result.current.send({ ...request, now: false }, { text: "files", attachments: ["/hosted/f1"], requestId: "exact" }, "files"));
  expect(hook.result.current.shown!.blocks.at(-1)!.id).toBe("exact");
});

it("sends a second quick message only after the first took hold, planned on what the conversation then shows", async () => {
  const { calls, hook } = setup();
  act(() => hook.result.current.send({ ...request, now: true }, { text: "one", attachments: [] }, "one"));
  act(() => hook.result.current.send({ ...request, now: true }, { text: "two", attachments: [] }, "two"));
  expect(hook.result.current.shown!.blocks.map((block) => block.kind === "message" && block.text)).toEqual(["one", "two"]);
  await vi.waitFor(() => expect(calls).toHaveLength(1));

  await act(async () => calls[0]!.reply.resolve("continue"));
  hook.rerender({ current: { ...request, working: true }, run: null });
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]!.request.working).toBe(true);
  expect(calls[1]!.message.text).toBe("two");
});
