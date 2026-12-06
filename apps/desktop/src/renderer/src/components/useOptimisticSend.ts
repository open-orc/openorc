import { useMemo, type RefObject } from "react";
import { queuedWithOutgoing, queueing, useOutbox, useOutgoing, withOutgoing, type OutgoingMessage, type Route, type RunTranscript, type SubmitPlan, type SubmitRequest } from "@openorc/client";
import type { QueuedMessage } from "@openorc/protocol";
import { outbox } from "../lib/outbox";
import type { ComposerHandle } from "./Composer";

type Submitter = { submit(request: SubmitRequest, message: OutgoingMessage): Promise<SubmitPlan["kind"]> };

const NO_QUEUE: QueuedMessage[] = [];
const newId = () => crypto.randomUUID();

/**
 * Sends the way a chat does, through the window's outbox: a message shows in the conversation, or in the queue while a
 * turn runs, the moment it is sent, and the composer is free again. One that does not go stays with Retry and Edit,
 * which puts its words and files back in the composer.
 */
export function useOptimisticSend({
  conversationId,
  submitter,
  request,
  run,
  queued = NO_QUEUE,
  composer,
  route,
}: {
  conversationId: string;
  submitter: Submitter;
  request: Omit<SubmitRequest, "now">;
  /** The conversation as recorded, which the messages still on their way join at its end. */
  run: RunTranscript | null;
  /** The thread's queue as the Mac holds it. */
  queued?: QueuedMessage[] | undefined;
  composer: RefObject<ComposerHandle | null>;
  /** Where a message goes instead of to the agent, when somewhere else takes it. */
  route?: ((message: OutgoingMessage) => Route | undefined) | undefined;
}) {
  const { send } = useOutbox(outbox, {
    key: conversationId,
    submitter,
    request,
    queued,
    newId,
    giveBack: (draft) => composer.current?.append(draft.text, draft.attachments),
    route,
  });
  const outgoing = useOutgoing(outbox, conversationId);
  const shown = useMemo(() => withOutgoing(run, outgoing), [run, outgoing]);
  const shownQueue = useMemo(() => queuedWithOutgoing(queued, outgoing), [queued, outgoing]);
  return {
    send: (sent: SubmitRequest, message: OutgoingMessage) => send(sent, message, { text: message.text, attachments: message.attachments }),
    run: shown,
    queued: shownQueue,
    /** A message is on its way into the queue, whose own controls wait for it. */
    queueing: queueing(outgoing),
    /** A message is still on its way to the agent. */
    sending: outgoing.some((message) => message.landedAt === undefined && message.error === undefined),
  };
}
