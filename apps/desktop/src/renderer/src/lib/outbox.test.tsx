import { createOutbox, type Outgoing } from "@openorc/client";
import { afterEach, expect, it, vi } from "vitest";
import { clearHostedOutbox, outbox, recoveryStore, type SentDraft } from "./outbox";
import { hostedConversationDraftKey } from "./task-thread-storage";

const scope = "conversation.thread";
const message = (id: string): Outgoing<SentDraft> => ({
  id,
  text: id,
  attachments: [],
  at: 1,
  place: "conversation",
  queuedBefore: [],
  now: false,
  message: { text: id, attachments: [] },
  task: undefined,
  draft: { text: id, attachments: [] },
});
afterEach(() => {
  localStorage.clear();
  outbox.forget(() => true);
});

it("retains both windows’ failures made from the same empty snapshot and propagates an individual removal", () => {
  const a = createOutbox(recoveryStore);
  const b = createOutbox(recoveryStore);
  const stopA = a.subscribe(scope, vi.fn());
  const stopB = b.subscribe(scope, vi.fn());
  try {
    a.add(scope, message("one"));
    b.add(scope, message("two"));
    for (const [box, id] of [
      [a, "one"],
      [b, "two"],
    ] as const)
      box.change(scope, id, (row) => ({ ...row, error: "offline" }));
    // Storage events are asynchronous across renderers. Both failures happened before either event arrived.
    const keys = Object.keys(localStorage);
    expect(keys).toHaveLength(2);
    for (const key of keys) window.dispatchEvent(new StorageEvent("storage", { key }));
    for (const box of [a, b, createOutbox(recoveryStore)]) expect(box.read(scope).map((row) => row.id)).toEqual(["one", "two"]);
    a.remove(scope, "one");
    window.dispatchEvent(new StorageEvent("storage", { key: keys.find((key) => localStorage.getItem(key) === null) ?? null }));
    expect(b.read(scope).map((row) => row.id)).toEqual(["two"]);
    expect(createOutbox(recoveryStore).read(scope)).toEqual(b.read(scope));
  } finally {
    stopA();
    stopB();
  }
});

it("purges the departing member's scope including pending callbacks, preserving the other member, origin and space", () => {
  const origin = "https://api.example.com";
  const key = (accountId: string, spaceId: string, apiOrigin = origin) => hostedConversationDraftKey({ accountId, spaceId, apiOrigin }, "shared");
  const removed = key("ada", "org");
  const otherSpace = key("ada", "personal");
  const otherMember = key("bea", "org");
  const otherOrigin = key("ada", "org", "https://elsewhere.example.com");
  for (const scope of [removed, otherSpace, otherMember, otherOrigin]) outbox.add(scope, { ...message("unsent"), error: "offline" });
  outbox.add(removed, message("held"));
  const storage = { keys: () => Object.keys(localStorage), removeItem: (key: string) => localStorage.removeItem(key) };
  const change = { previousIdentity: JSON.stringify([origin, "ada"]), spaceIds: ["org"], removed: ["org"], generation: 2 };
  clearHostedOutbox(storage, { ...change, reason: "membership" });
  outbox.change(removed, "held", (row) => ({ ...row, error: "late refusal" }));
  expect(outbox.read(removed)).toEqual([]);
  expect(recoveryStore.read(removed)).toEqual([]);
  expect(recoveryStore.read(otherSpace)).toHaveLength(1);
  clearHostedOutbox(storage, { ...change, reason: "account" });
  expect(outbox.read(otherSpace)).toEqual([]);
  for (const scope of [otherMember, otherOrigin]) expect(recoveryStore.read(scope)).toHaveLength(1);
});
