import { createOutbox, type Outgoing } from "@openorc/client";
import { createContext, useContext } from "react";
import { shownMacId, storage } from "../client";
import type { Draft } from "./drafts";

/** The Mac and thread captured by the screen. Escape dots because they separate the two IDs on disk. */
export const phoneConversationKey = (macId: string | null, threadId: string) => [macId ?? "none", threadId].map((part) => encodeURIComponent(part).replaceAll(".", "%2E")).join(".");

function kept(scope: string): Outgoing<Draft>[] {
  try {
    const saved: unknown = JSON.parse(storage.getString("unsent." + scope) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function save(scope: string, messages: Outgoing<Draft>[]) {
  if (messages.length) storage.set("unsent." + scope, JSON.stringify(messages));
  else storage.remove("unsent." + scope);
}

/** MMKV has one synchronous writer on the phone. Each operation updates one ID in the current stored value. */
export const outbox = createOutbox<Draft>({
  read: kept,
  put: (scope, message) => save(scope, [...kept(scope).filter((each) => each.id !== message.id), message]),
  remove: (scope, id) =>
    save(
      scope,
      kept(scope).filter((each) => each.id !== id),
    ),
});

export const OutboxKey = createContext<string | null>(null);

export function usePhoneConversationKey(threadId: string) {
  return useContext(OutboxKey) ?? phoneConversationKey(shownMacId(), threadId);
}
