import { createOutbox } from "@openorc/client";
import { createContext } from "react";
import type { Draft } from "./drafts";

/** This phone's messages on their way, by thread; Edit puts a draft back in its composer. */
export const outbox = createOutbox<Draft>();

/** The thread a transcript shows, whose messages that did not go take Retry and Edit there. */
export const OutboxKey = createContext<string | null>(null);
