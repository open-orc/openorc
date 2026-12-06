import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OutgoingMessage, SubmitPlan, SubmitRequest } from "@openorc/client";
import type { HostedFileScope } from "@openorc/protocol";
import { useConversationDraft } from "../lib/conversation-draft";
import { readDraft, writeDraft } from "../lib/drafts";
import { outbox } from "../lib/outbox";
import { useTaskComposerDraft } from "../lib/task-composer-draft";
import { hostedConversationDraftKey, preparedTaskDraft, stageStoredTask } from "../lib/task-thread-storage";
import { onlineReference, onlineTask } from "../lib/test-fixtures/online-task";
import { useOptimisticSend } from "./useOptimisticSend";

vi.mock("../lib/organization-content-gate", () => ({ organizationContentGate: { capture: () => ({ current: () => true }) } }));
vi.mock("../lib/client", () => ({ useRpcMutation: () => ({ mutate: vi.fn(), error: null }) }));

const idle: Omit<SubmitRequest, "now"> = {
  target: { kind: "thread", threadId: "thread" },
  working: false,
  live: false,
  activeRun: undefined,
  agentsUsed: [],
  choice: { agent: "codex", model: "model-one", effort: null },
  mode: "act",
  permission: "review",
  permissionReady: true,
  compacting: false,
  waitForSave: async () => undefined,
};
const working = { ...idle, working: true };

type Call = { request: SubmitRequest; message: OutgoingMessage; reject(error: Error): void };
function sends() {
  const calls: Call[] = [];
  const submit = (request: SubmitRequest, message: OutgoingMessage) => new Promise<SubmitPlan["kind"]>((_resolve, reject) => calls.push({ request, message, reject }));
  return { calls, submitter: { submit, status: async () => false } };
}
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("gives a queued message the queue refused back to the composer while it shows", async () => {
  const { calls, submitter } = sends();
  const hook = renderHook(() => useOptimisticSend({ submitter, request: working, run: null, draftKey: "conversation.thread" }));
  act(() => hook.result.current.send({ ...working, now: false }, { text: "keep these words", attachments: ["/a/shot.png"] }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.reject(new Error("Queue is full")));
  expect(readDraft("conversation.thread", { text: "untouched" }).text).toBe("keep these words");
});

it.each([
  { files: "this Mac's", hostedFiles: undefined, kept: () => readDraft("conversation.thread.attachments", { attachments: [] as { path: string }[] }).attachments.map((file) => file.path) },
  { files: "a cloud draft's", hostedFiles: null, kept: () => readDraft("conversation.thread.attachments.returned", { paths: [] as string[] }).paths },
])("keeps a queued message refused after its composer closed in the saved draft, after what was typed since, with $files files", async ({ hostedFiles, kept }) => {
  const { calls, submitter } = sends();
  const hook = renderHook(() => useOptimisticSend({ submitter, request: working, run: null, draftKey: "conversation.thread", hostedFiles }));
  act(() => hook.result.current.send({ ...working, now: false }, { text: "keep these words", attachments: ["/a/shot.png"] }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  // The person typed on and opened another thread: the composer is gone when the queue refuses the message.
  writeDraft("conversation.thread", { text: "typed since" });
  hook.unmount();
  await act(async () => calls[0]!.reject(new Error("Queue is full")));
  expect(readDraft("conversation.thread", { text: "" }).text).toBe("typed since\nkeep these words");
  expect(kept()).toEqual(["/a/shot.png"]);
  expect(outbox.read("conversation.thread")).toEqual([]);
});

it("puts the prepared task back with a task's message that did not go and is edited, so sending it again is the same task send", async () => {
  const threadId = "carrying-thread";
  const scope: HostedFileScope = {
    apiOrigin: "https://example.com",
    accountId: onlineReference.accountId,
    spaceId: onlineReference.spaceId,
    destination: { kind: "hosted", projectId: onlineReference.projectId, threadId },
  };
  const key = hostedConversationDraftKey(scope, threadId);
  stageStoredTask(scope, onlineReference, { accessRevision: 1, task: onlineTask(), threadId, created: true, draft: "Task prompt" });
  const { calls, submitter } = sends();
  const hook = renderHook(() => {
    const draft = useConversationDraft({ draftKey: key, threadId: null, initialText: "" });
    const task = useTaskComposerDraft({ scope, threadId, draftKey: key, prompt: draft.prompt, setPrompt: draft.setPrompt });
    const optimistic = useOptimisticSend({ submitter, request: { ...idle, task: task.task }, run: null, draftKey: key, hostedFiles: scope, task });
    return { draft, task, optimistic };
  });
  const prepared = hook.result.current.task.task!;
  expect(hook.result.current.draft.prompt).toBe("Task prompt");

  // As the conversation sends it: the message shows at once and the draft gives up its task.
  act(() => {
    hook.result.current.optimistic.send({ ...idle, task: prepared, now: false }, { text: "Task prompt", attachments: [] });
    hook.result.current.task.accepted("Task prompt");
  });
  expect(preparedTaskDraft(key)).toBeNull();
  expect(hook.result.current.task.task).toBeUndefined();
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(JSON.parse(calls[0]!.request.sender!)).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), scope.accountId, scope.spaceId]);
  expect(calls[0]!.request.task).toEqual(prepared);
  await act(async () => calls[0]!.reject(new Error("offline")));

  act(() => outbox.edit(key, prepared.requestId));
  expect(hook.result.current.draft.prompt).toBe("Task prompt");
  expect(hook.result.current.task.task).toEqual(prepared);
  expect(outbox.read(key)).toEqual([]);
});

it.each(["conversation.quota", "conversation.quota.attachments"])("retains the entire recovery row when Edit cannot write %s, then restores it once", async (blocked) => {
  const key = "conversation.quota";
  const text = "x".repeat(4631);
  const { calls, submitter } = sends();
  const hook = renderHook(() => useOptimisticSend({ submitter, request: idle, run: null, draftKey: key }));
  act(() => hook.result.current.send({ ...idle, now: false }, { text, attachments: ["/a/file"] }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await act(async () => calls[0]!.reject(new Error("offline")));
  const original = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, name, value) {
    if (name === `openorc.draft.${blocked}`) throw new DOMException("Quota exceeded", "QuotaExceededError");
    original.call(this, name, value);
  });
  const id = outbox.read(key)[0]!.id;
  try {
    act(() => outbox.edit(key, id));
    expect(outbox.read(key)[0]?.error).toMatch(/saved/);
    expect(readDraft(key, { text: "" }).text).toBe("");
    outbox.forget((scope) => scope === key);
    expect(outbox.read(key)[0]?.draft).toEqual({ text, attachments: ["/a/file"] });
  } finally {
    full.mockRestore();
  }
  act(() => outbox.edit(key, id));
  expect(outbox.read(key)).toEqual([]);
  expect(readDraft(key, { text: "" }).text).toBe(text);
  expect(readDraft(key + ".attachments", { attachments: [] }).attachments).toMatchObject([{ path: "/a/file" }]);
});
