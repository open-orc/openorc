import { createOutbox } from "@openorc/client";
import { createContext } from "react";

/** What the composer held for a message on its way: its words and the paths of its files, which Edit puts back. */
export interface SentDraft {
  text: string;
  attachments: string[];
}

/** This window's messages on their way, by conversation. */
export const outbox = createOutbox<SentDraft>();

/** The conversation a transcript shows, whose messages that did not go take Retry and Edit there. */
export const OutboxKey = createContext<string | null>(null);
