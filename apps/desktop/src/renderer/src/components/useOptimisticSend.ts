import { useMemo } from "react";
import { queuedWithOutgoing, queueing, useOutbox, useOutgoing, withOutgoing, type OutgoingMessage, type Route, type RunTranscript, type SubmitPlan, type SubmitRequest } from "@openorc/client";
import { hostedSender } from "@openorc/hosted";
import type { HostedFileScope, OnlineTaskThreadDraft, QueuedMessage } from "@openorc/protocol";
import { restoreDraftAttachments, returnedAttachment } from "../lib/composer-attachments";
import { announceDraft, withReturnedWords } from "../lib/conversation-draft";
import { outbox, type SentDraft } from "../lib/outbox";
import { keepReturnedFiles } from "../lib/returned-files";
import { readDraft, writeDraft } from "../lib/drafts";

type Submitter = { status(request: Omit<SubmitRequest, "now">, id: string): Promise<boolean>; submit(request: SubmitRequest, message: OutgoingMessage): Promise<SubmitPlan["kind"]> };

const NO_QUEUE: QueuedMessage[] = [];
const newId = () => crypto.randomUUID();

/** Where a composer saves what it holds, which takes a message back once the composer has closed. */
interface SavedDraft {
  draftKey: string;
  prompt?: string;
  /** As the composer is given it: with one, even null, the files are a cloud draft's, which the composer restores when it next shows. */
  hostedFiles?: HostedFileScope | null | undefined;
}

/** The prepared task a composer holds, which goes with its message and comes back with it. */
interface PreparedTask {
  held: OnlineTaskThreadDraft | undefined;
  canRestore(): boolean;
}

/**
 * A message back in a composer that has closed, as when another thread opened before its send failed: its words after
 * what the saved draft holds, which the send had emptied, and its files with the draft's, for the composer to open on.
 */
function returnToSavedDraft({ draftKey, hostedFiles, prompt = "" }: SavedDraft, draft: SentDraft, task?: PreparedTask) {
  const rawKey = `openorc.draft.${draftKey}`;
  const before = localStorage.getItem(rawKey);
  const current = readDraft<{ text: string; task?: OnlineTaskThreadDraft }>(draftKey, { text: prompt });
  if (draft.task && (!task?.canRestore() || (current.task && current.task.requestId !== draft.task.requestId))) throw new Error("The prepared task can’t be put back in this draft.");
  const text = draft.text ? withReturnedWords(current.text, draft.text) : current.text;
  if (!writeDraft(draftKey, { ...current, text, ...(draft.task && { task: draft.task }) })) throw new Error("The draft couldn’t be saved on this device.");
  try {
    if (hostedFiles !== undefined) keepReturnedFiles(`${draftKey}.attachments`, draft.attachments, true);
    else restoreDraftAttachments(`${draftKey}.attachments`, draft.attachments.map(returnedAttachment), true);
  } catch (error) {
    if (before === null) localStorage.removeItem(rawKey);
    else localStorage.setItem(rawKey, before);
    throw error;
  }
  announceDraft(draftKey, text);
}

/**
 * Sends the way a chat does, through the window's outbox: a message shows in the conversation, or in the queue while a
 * turn runs, the moment it is sent, and the composer is free again. One that does not go stays with Retry and Edit,
 * which puts its words, its files and its prepared task back in the composer.
 */
export function useOptimisticSend({
  submitter,
  request,
  run,
  queued = NO_QUEUE,
  task,
  route,
  ...saved
}: SavedDraft & {
  submitter: Submitter;
  request: Omit<SubmitRequest, "now">;
  /** The conversation as recorded, which the messages not in it yet join. */
  run: RunTranscript | null;
  /** The thread's queue as the Mac holds it. */
  queued?: QueuedMessage[] | undefined;
  task?: PreparedTask | undefined;
  /** Where a message goes instead of to the agent, when somewhere else takes it. */
  route?: ((message: OutgoingMessage) => Route | undefined) | undefined;
}) {
  const { send } = useOutbox(outbox, {
    key: saved.draftKey,
    submitter,
    request: saved.hostedFiles ? { ...request, sender: hostedSender(saved.hostedFiles) } : request,
    newId,
    giveBack: (draft) => returnToSavedDraft(saved, draft, task),
    route,
  });
  const outgoing = useOutgoing(outbox, saved.draftKey, run, queued);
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
