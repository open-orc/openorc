// @vitest-environment jsdom
import type { RpcMethod, SpacesStatus } from "@openorc/protocol";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import type { FakeMac } from "../test-fixtures/fake-mac";
import { felt } from "../test-fixtures/haptics";
import { KEYBOARD_LEFTOVER_MS } from "./keyboard-leftover";
import { currentPhoneScope, outbox, reconcilePhoneOutbox, rememberPhoneMember, forgetPhoneMember } from "./outbox";
import { useComposer, type ComposerInput } from "./use-composer";

/** A Mac whose `runs.start` answers when the test says, recording each start. */
const mac = vi.hoisted(() => ({ shown: "mac-1", phone: null as FakeMac | null, starts: [] as { text: string; done: (value: unknown) => void; fail: (error: Error) => void }[] }));

vi.mock("../client", async () => {
  const { fakeMac } = await import("../test-fixtures/fake-mac");
  mac.phone = fakeMac((method: RpcMethod, params) =>
    method === "runs.start" ? new Promise((done, fail) => mac.starts.push({ text: (params as { prompt: string }).prompt, done, fail })) : Promise.resolve(null),
  );
  return { ...mac.phone.module, shownMacId: () => mac.shown };
});
vi.mock("./use-image-attach", () => ({ useImageAttach: () => ({ uploading: 0, chooseImages: () => undefined }) }));

const input = (disabledReason: string | null = null): ComposerInput => ({
  threadId: "t1",
  queued: [],
  request: {
    target: { kind: "thread", threadId: "t1" },
    working: false,
    live: false,
    activeRun: undefined,
    agentsUsed: [],
    choice: { agent: "codex", model: "gpt", effort: null },
    mode: "act",
    permission: "trusted",
    permissionReady: true,
    compacting: false,
    waitForSave: () => Promise.resolve(),
  },
  live: null,
  working: false,
  canSteer: false,
  disabledReason,
  onSent: () => undefined,
});

/** A moment passes, as it does before a person types again after Send. */
const aMomentLater = () => vi.setSystemTime(Date.now() + 1_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  mac.shown = "mac-1";
  mac.starts.length = 0;
  felt.length = 0;
  mac.phone!.saved.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const message of outbox.read("mac-1.t1")) outbox.remove("mac-1.t1", message.id);
});

it("shows a message as sent and empties the prompt at once, so what is written meanwhile goes as the next message", async () => {
  const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("Run the tests"));
  act(() => composer.result.current.primary());
  expect(outbox.read("mac-1.t1").map((message) => message.text)).toEqual(["Run the tests"]);
  expect(felt).toEqual(["success"]);
  await waitFor(() => expect(mac.starts).toHaveLength(1));
  aMomentLater();
  act(() => composer.result.current.setText(`${composer.result.current.draft.text}and the lint`));
  expect(composer.result.current.controls.canSend).toBe(true);
  await act(async () => mac.starts[0]!.done({ id: "r1", threadId: "t1" }));
  expect(composer.result.current.draft.text).toBe("and the lint");
  act(() => composer.result.current.primary());
  await waitFor(() => expect(mac.starts).toHaveLength(2));
  expect(mac.starts.map((start) => start.text)).toEqual(["Run the tests", "and the lint"]);
});

it("keeps out the autocorrection iOS lands in the emptied prompt as it sends, but not what is typed next", async () => {
  const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("Wiht"));
  act(() => composer.result.current.primary());
  // iOS had "With" pending for the last word, and puts it in the field the send just emptied, at once.
  act(() => composer.result.current.setText("With"));
  expect(composer.result.current.draft.text).toBe("");
  act(() => composer.result.current.setText("a"));
  expect(composer.result.current.draft.text).toBe("a");
  await waitFor(() => expect(mac.starts).toHaveLength(1));
  expect(mac.starts[0]!.text).toBe("Wiht");
});

it("takes a word the reader puts in a moment after the send, such as a suggestion", () => {
  const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("Ship it"));
  act(() => composer.result.current.primary());
  vi.setSystemTime(Date.now() + KEYBOARD_LEFTOVER_MS);
  act(() => composer.result.current.setText("Thanks"));
  expect(composer.result.current.draft.text).toBe("Thanks");
});

it("keeps a message that did not go where it shows, and Edit puts it back ahead of anything written since", async () => {
  const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("Run the tests"));
  act(() => composer.result.current.primary());
  await waitFor(() => expect(mac.starts).toHaveLength(1));
  aMomentLater();
  act(() => composer.result.current.setText("and the lint"));
  await act(async () => mac.starts[0]!.fail(new Error("The Mac went away.")));
  const [failed] = outbox.read("mac-1.t1");
  expect(failed).toMatchObject({ text: "Run the tests", error: "The Mac went away." });
  expect(composer.result.current.draft.text).toBe("and the lint");
  act(() => outbox.edit("mac-1.t1", failed!.id));
  expect(composer.result.current.draft.text).toBe("Run the tests\nand the lint");
  expect(outbox.read("mac-1.t1")).toEqual([]);
});

it("keeps a message that did not go on the phone, per Mac and thread, until Edit takes it back", async () => {
  const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("Run the tests"));
  act(() => composer.result.current.primary());
  await waitFor(() => expect(mac.starts).toHaveLength(1));
  expect(mac.phone!.saved.get("unsent.mac-1.t1")).toContain("Run the tests");
  await act(async () => mac.starts[0]!.fail(new Error("The Mac went away.")));
  expect(JSON.parse(mac.phone!.saved.get("unsent.mac-1.t1")!)).toMatchObject([{ text: "Run the tests", error: "The Mac went away.", draft: { text: "Run the tests" } }]);
  act(() => outbox.edit("mac-1.t1", outbox.read("mac-1.t1")[0]!.id));
  expect(mac.phone!.saved.get("unsent.mac-1.t1")).toBeUndefined();
});

it("keeps Mac A's delayed refusal under A when Mac B has opened the same thread ID", async () => {
  const a = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => a.result.current.setText("For A"));
  act(() => a.result.current.primary());
  await waitFor(() => expect(mac.starts).toHaveLength(1));
  a.unmount();
  mac.shown = "mac-B";
  const b = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  await act(async () => mac.starts[0]!.fail(new Error("A disconnected")));
  expect(outbox.read("mac-B.t1")).toEqual([]);
  expect(mac.phone!.saved.has("unsent.mac-B.t1")).toBe(false);
  expect(mac.phone!.saved.get("unsent.mac-1.t1")).toContain("For A");
  expect(b.result.current.draft.text).toBe("");
  b.unmount();
  outbox.forget(() => true);
  mac.shown = "mac-1";
  const reopened = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => outbox.edit("mac-1.t1", outbox.read("mac-1.t1")[0]!.id));
  expect(reopened.result.current.draft.text).toBe("For A");
});

it("still shows a message that did not go after iOS ended the app, and Edit puts its draft back", () => {
  // What the phone kept for a thread this run of the app has not opened yet.
  const kept = { id: "user-kept", text: "Run the tests", attachments: [], at: 1, place: "conversation", now: false, message: { text: "Run the tests", attachments: [] } };
  mac.phone!.saved.set("unsent.mac-1.t9", JSON.stringify([{ ...kept, draft: { text: "Run the tests", images: [] }, error: "The Mac went away.", failedAt: 2 }]));
  const reopened = { ...input(), threadId: "t9" };
  const composer = renderHook(() => useComposer(reopened), { wrapper: mac.phone!.wrapper });
  expect(outbox.read("mac-1.t9")).toMatchObject([{ id: "user-kept", text: "Run the tests", error: "The Mac went away." }]);
  act(() => outbox.edit("mac-1.t9", "user-kept"));
  expect(composer.result.current.draft.text).toBe("Run the tests");
  expect(outbox.read("mac-1.t9")).toEqual([]);
  expect(mac.phone!.saved.get("unsent.mac-1.t9")).toBeUndefined();
});

it("sends once for two quick taps, and keeps no saved draft of what went", async () => {
  const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("Ship it"));
  act(() => {
    composer.result.current.primary();
    composer.result.current.primary();
  });
  await waitFor(() => expect(mac.starts).toHaveLength(1));
  await act(async () => mac.starts[0]!.done({ id: "r1", threadId: "t1" }));
  await waitFor(() => expect(composer.result.current.draft.text).toBe(""));
  expect(mac.starts.map((start) => start.text)).toEqual(["Ship it"]);
  expect(mac.phone!.saved.get("draft.mac-1.t1")).toBeUndefined();
});

it("saves a draft change that lands after the reader left the thread", () => {
  const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
  const setText = composer.result.current.setText;
  act(() => setText("Written"));
  composer.unmount();
  setText("Written while");
  setText("Written while leaving");
  expect(JSON.parse(mac.phone!.saved.get("draft.mac-1.t1")!)).toMatchObject({ text: "Written while leaving" });
});

it("says why Send is dim only when the dim pill is tapped, with a warning tap", () => {
  const composer = renderHook(({ reason }) => useComposer(input(reason)), { wrapper: mac.phone!.wrapper, initialProps: { reason: "Loading history…" as string | null } });
  act(() => composer.result.current.setText("Hello"));
  expect(composer.result.current.dimReason).toBeNull();
  act(() => composer.result.current.explainDim());
  expect(composer.result.current.dimReason).toBe("Loading history…");
  expect(felt).toEqual(["warning"]);
  composer.rerender({ reason: null });
  expect(composer.result.current.dimReason).toBeNull();
  expect(mac.starts).toHaveLength(0);
});

it("posts a draft that tags someone as a note to them, even while a turn runs, and puts it back with its tags if it fails", async () => {
  const posted: unknown[] = [];
  let refuse = true;
  const notes = {
    threadId: "t1",
    viewerId: "u-riley",
    post: async (note: unknown) => {
      posted.push(note);
      if (refuse) throw new Error("This note tags someone who can't read the thread.");
    },
  };
  const composer = renderHook(() => useComposer({ ...input(), working: true, live: { runId: "r1" }, notes }), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("look at the footer"));
  act(() => composer.result.current.tag({ id: "u-mara", name: "Mara Okafor" }, { noteId: "n1", authorId: "u-mara" }));
  expect(composer.result.current.isNote).toBe(true);
  // A turn runs, yet the pill posts the note rather than stopping the turn or joining it.
  expect(composer.result.current.controls.primary).not.toBe("stop");
  act(() => composer.result.current.primary());
  await waitFor(() => expect(composer.result.current.error).toBe("This note tags someone who can't read the thread."));
  expect(posted).toEqual([{ text: "@Mara Okafor look at the footer", mentions: [{ userId: "u-mara", start: 0, end: 12 }], replyTo: "n1" }]);
  expect(composer.result.current.draft).toMatchObject({ text: "@Mara Okafor look at the footer", tags: [{ id: "u-mara", name: "Mara Okafor" }] });
  refuse = false;
  act(() => composer.result.current.primary());
  await waitFor(() => expect(posted).toHaveLength(2));
  await waitFor(() => expect(composer.result.current.draft.text).toBe(""));
  expect(mac.starts).toHaveLength(0);
});

it("holds a note that carries images, in the shared words", () => {
  const notes = { threadId: "t1", viewerId: null, post: async () => undefined };
  const composer = renderHook(() => useComposer({ ...input(), notes }), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.stage("@Mara can you retry the save?", { id: "u-mara", name: "Mara" }));
  expect(composer.result.current.controls.canSend).toBe(true);
  mac.phone!.saved.set("draft.mac-1.t1", JSON.stringify({ text: "@Mara can you retry the save?", images: [{ path: "/a.png", preview: "a" }], tags: [{ id: "u-mara", name: "Mara" }] }));
  const held = renderHook(() => useComposer({ ...input(), notes }), { wrapper: mac.phone!.wrapper });
  expect(held.result.current.controls.canSend).toBe(false);
  act(() => held.result.current.explainDim());
  expect(held.result.current.dimReason).toBe("Remove the attachments to post a note.");
});

it("folds the conversation instead of sending a draft that is /compact alone", async () => {
  const compact = vi.fn(async () => null);
  const composer = renderHook(() => useComposer({ ...input(), compact }), { wrapper: mac.phone!.wrapper });
  act(() => composer.result.current.setText("/compact"));
  act(() => composer.result.current.primary());
  await waitFor(() => expect(compact).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(composer.result.current.draft.text).toBe(""));
  expect(mac.starts).toHaveLength(0);
});

it("never restores a departing member’s text in another member’s composer on the same paired Mac", async () => {
  const cache = mac.phone!.module.queryClient;
  function signIn(account: string) {
    const member = { accountId: account, spaceId: "shared" };
    cache.setQueryData(["spaces.status", {}], { state: "ready", reach: "live", userId: account, personalSpaceId: "personal", spaces: [{ id: "shared" }], originId: "server" });
    cache.setQueryData(["threads.get", { id: "t1" }], { owner: { brain: "hosted", member } });
    rememberPhoneMember(cache.getQueryData(["spaces.status", {}])!);
    return currentPhoneScope("t1")!;
  }
  const original = signIn("riley");
  try {
    const first = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
    act(() => first.result.current.setText("private draft"));
    act(() => first.result.current.primary());
    await waitFor(() => expect(mac.starts).toHaveLength(1));
    await act(async () => mac.starts[0]!.fail(new Error("offline")));
    const id = outbox.read(original)[0]!.id;
    first.unmount();
    forgetPhoneMember();
    expect(mac.phone!.saved.has("unsent." + original)).toBe(false);
    outbox.forget(() => true);
    const other = signIn("mara");
    const second = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
    act(() => outbox.edit(other, id));
    expect(second.result.current.draft.text).toBe("");
    expect(other).not.toBe(original);
    expect(outbox.read(original)).toEqual([]);
  } finally {
    cache.clear();
  }
});

it("sends through an older Mac with a session-only hosted draft and recovery", async () => {
  const { queryClient: cache } = mac.phone!.module;
  cache.setQueryData(["threads.get", { id: "t1" }], { owner: { brain: "hosted", reach: "live" } });
  cache.setQueryData(["spaces.status", {}], { state: "ready", reach: "live", userId: "riley", spaces: [] });
  try {
    const scope = currentPhoneScope("t1");
    expect(scope).toBeTruthy();
    mac.phone!.saved.set("draft.mac-1.t1", JSON.stringify({ text: "unattributed", images: [] }));
    const composer = renderHook(() => useComposer(input()), { wrapper: mac.phone!.wrapper });
    expect(composer.result.current.draft.text).toBe("");
    act(() => composer.result.current.setText("old peer"));
    act(() => composer.result.current.primary());
    await waitFor(() => expect(mac.starts[0]?.text).toBe("old peer"));
    await act(async () => mac.starts[0]!.fail(new Error("offline")));
    expect([...mac.phone!.saved.values()].join("")).not.toContain("old peer");
    act(() => outbox.edit(scope!, outbox.read(scope!)[0]!.id));
    expect(composer.result.current.draft.text).toBe("old peer");
    cache.setQueryData(["spaces.status", {}], { state: "ready", reach: "live", userId: "mara", spaces: [] });
    expect(currentPhoneScope("t1")).not.toBe(scope);
  } finally {
    cache.clear();
  }
});

it("keeps the older Mac’s draft across a reconnect and clears it on an account change", () => {
  const {
    module: { link, queryClient },
    wrapper,
  } = mac.phone!;
  const connected = link.getState();
  assert(connected.kind === "connected");
  const state = vi.spyOn(link, "getState").mockReturnValue({ ...connected, serial: 2 });
  const open = () => renderHook(() => useComposer(input()), { wrapper });
  const hear = (userId: string) => {
    const status: SpacesStatus = {
      state: "ready",
      reach: "live",
      userId,
      apiOrigin: "",
      personalSpaceId: "personal",
      spaces: [],
      create: { allowed: false, reason: null },
      invitations: [],
      heardAt: 1,
      error: null,
    };
    queryClient.setQueryData(["spaces.status", {}], status);
    reconcilePhoneOutbox(status, mac.shown);
  };
  queryClient.setQueryData(["threads.get", { id: "t1" }], { owner: { brain: "hosted", reach: "live" } });
  try {
    hear("riley");
    const first = open();
    act(() => first.result.current.setText("Keep my reply while I check Settings"));
    first.unmount();

    state.mockReturnValue({ ...connected, serial: 3 });
    hear("riley");
    const reconnected = open();
    expect(reconnected.result.current.draft.text).toBe("Keep my reply while I check Settings");
    reconnected.unmount();

    hear("mara");
    const other = open();
    expect(other.result.current.draft.text).toBe("");
    other.unmount();
    hear("riley");
    expect(open().result.current.draft.text).toBe("");
  } finally {
    state.mockRestore();
    queryClient.clear();
  }
});
