import { createOutbox, type Outgoing } from "@openorc/client";
import { createContext } from "react";
import { shownMacId, storage } from "../client";
import type { Draft } from "./drafts";

const unsentKey = (threadId: string) => `unsent.${shownMacId() ?? "none"}.${threadId}`;

function kept(threadId: string): Outgoing<Draft>[] {
  try {
    const saved: unknown = JSON.parse(storage.getString(unsentKey(threadId)) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/**
 * This phone's messages on their way, by thread; Edit puts a draft back in its composer. One that did not go is kept
 * on the phone per Mac and thread, as drafts are, so it still waits after iOS ends the app.
 */
export const outbox = createOutbox<Draft>({
  read: kept,
  write: (threadId, messages) => (messages.length ? storage.set(unsentKey(threadId), JSON.stringify(messages)) : storage.remove(unsentKey(threadId))),
});

/** The thread a transcript shows, whose messages that did not go take Retry and Edit there. */
export const OutboxKey = createContext<string | null>(null);
