import { createOutbox, type Outgoing } from "@openorc/client";
import type { OnlineTaskThreadDraft } from "@openorc/protocol";
import { createContext } from "react";
import { readDraft, removeDraft, writeDraft } from "./drafts";

/**
 * What the composer held for a message on its way: its words, the paths of its files and the task prepared with it,
 * which Edit puts back.
 */
export interface SentDraft {
  text: string;
  attachments: string[];
  task?: OnlineTaskThreadDraft;
}

const unsentKey = (conversationId: string) => `unsent.${conversationId}`;

/**
 * This window's messages on their way, by conversation. One that did not go is kept beside the drafts, so it still
 * waits with Retry and Edit after a reload or a quit.
 */
export const outbox = createOutbox<SentDraft>({
  read: (conversationId) => readDraft<{ messages: Outgoing<SentDraft>[] }>(unsentKey(conversationId), { messages: [] }).messages,
  write: (conversationId, messages) => (messages.length ? void writeDraft(unsentKey(conversationId), { messages }) : removeDraft(unsentKey(conversationId))),
});

/** The conversation a transcript shows, whose messages that did not go take Retry and Edit there. */
export const OutboxKey = createContext<string | null>(null);
