import { useMemo, type RefObject } from "react";
import { queuedWithOutgoing, queueing, useOutbox, useOutgoing, withOutgoing, type OutgoingMessage, type Route, type RunTranscript, type SubmitPlan, type SubmitRequest } from "@openorc/client";
import type { HostedFileScope, OnlineTaskThreadDraft, QueuedMessage } from "@openorc/protocol";
import { restoreDraftAttachments, returnedAttachment } from "../lib/composer-attachments";
import { returnToDraft } from "../lib/conversation-draft";
import { outbox, type SentDraft } from "../lib/outbox";
import { keepReturnedFiles } from "../lib/returned-files";
import type { ComposerHandle } from "./Composer";

type Submitter = { submit(request: SubmitRequest, message: OutgoingMessage): Promise<SubmitPlan["kind"]> };

const NO_QUEUE: QueuedMessage[] = [];
const newId = () => crypto.randomUUID();

/** Where a composer saves what it holds, which takes a message back once the composer has closed. */
interface SavedDraft {
  draftKey: string;
  /** As the composer is given it: with one, even null, the files are a cloud draft's, which the composer restores when it next shows. */
  hostedFiles?: HostedFileScope | null | undefined;
}

/** The prepared task a composer holds, which goes with its message and comes back with it. */
interface PreparedTask {
  held: OnlineTaskThreadDraft | undefined;
  returned(task: OnlineTaskThreadDraft): void;
}

/**
 * A message back in a composer that has closed, as when another thread opened before its send failed: its words after
 * what the saved draft holds, which the send had emptied, and its files with the draft's, for the composer to open on.
 */
function returnToSavedDraft({ draftKey, hostedFiles }: SavedDraft, draft: SentDraft): void {
  if (draft.text) returnToDraft(draftKey, draft.text, "");
  if (hostedFiles !== undefined) keepReturnedFiles(`${draftKey}.attachments`, draft.attachments);
  else restoreDraftAttachments(`${draftKey}.attachments`, draft.attachments.map(returnedAttachment));
}

/**
 * Sends the way a chat does, through the window's outbox: a message shows in the conversation, or in the queue while a
 * turn runs, the moment it is sent, and the composer is free again. One that does not go stays with Retry and Edit,
 * which puts its words, its files and its prepared task back in the composer.
 */
export function useOptimisticSend({
  conversation: { id: conversationId },
  submitter,
  request,
  run,
  queued = NO_QUEUE,
  composer,
  task,
  route,
  ...saved
}: SavedDraft & {
  /** The conversation whose outbox this is. */
  conversation: { id: string };
  submitter: Submitter;
  request: Omit<SubmitRequest, "now">;
  /** The conversation as recorded, which the messages not in it yet join. */
  run: RunTranscript | null;
  /** The thread's queue as the Mac holds it. */
  queued?: QueuedMessage[] | undefined;
  composer: RefObject<ComposerHandle | null>;
  task?: PreparedTask | undefined;
  /** Where a message goes instead of to the agent, when somewhere else takes it. */
  route?: ((message: OutgoingMessage) => Route | undefined) | undefined;
}) {
  const { send } = useOutbox(outbox, {
    key: conversationId,
    submitter,
    request,
    queued,
    newId,
    giveBack: (draft) => {
      if (composer.current) composer.current.append(draft.text, draft.attachments);
      else returnToSavedDraft(saved, draft);
      if (draft.task) task?.returned(draft.task);
    },
    route,
  });
  const outgoing = useOutgoing(outbox, conversationId);
  const shown = useMemo(() => withOutgoing(run, outgoing), [run, outgoing]);
  const shownQueue = useMemo(() => queuedWithOutgoing(queued, outgoing), [queued, outgoing]);
  return {
    send: (sent: SubmitRequest, message: OutgoingMessage) =>
      send(sent, message, { text: message.text, attachments: message.attachments, ...(sent.task && task?.held?.requestId === sent.task.requestId && { task: task.held }) }),
    run: shown,
    queued: shownQueue,
    /** A message is on its way into the queue, whose own controls wait for it. */
    queueing: queueing(outgoing),
    /** A message is still on its way to the agent. */
    sending: outgoing.some((message) => message.landedAt === undefined && message.error === undefined),
  };
}
