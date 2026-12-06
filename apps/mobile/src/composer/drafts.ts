import type { Quote } from "@openorc/client";
import { useCallback, useState } from "react";
import { composerStorage, currentPhoneScope } from "./outbox";
import type { DraftReply, DraftTag } from "./note-draft";

/** An image in a draft: where the Mac saved it, and the resized copy the phone shows. */
export interface DraftImage {
  path: string;
  preview: string;
}

export interface Draft {
  text: string;
  images: DraftImage[];
  /** In a cloud thread with notes: the people the words tag, which make the draft a note to them. */
  tags?: DraftTag[];
  /** The note the draft answers, by Reply on it. */
  reply?: DraftReply;
  /** Passages picked out of the conversation, each with what the person wrote about it; they go with the message. */
  quotes?: Quote[];
}

const EMPTY: Draft = { text: "", images: [] };
const keyOf = (scope: string) => "draft." + scope;

function read(scope: string): Draft {
  try {
    const saved = composerStorage(scope).getString(keyOf(scope));
    return saved ? { ...EMPTY, ...(JSON.parse(saved) as Partial<Draft>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

function write(scope: string, draft: Draft): void {
  if (draft.text || draft.images.length || draft.quotes?.length) composerStorage(scope).set(keyOf(scope), JSON.stringify(draft));
  else composerStorage(scope).remove(keyOf(scope));
}

/** Adds words to a thread's draft from outside its composer, after what is written there, as a task's button set not to send does. */
export function addToDraft(threadId: string, words: string): void {
  const scope = currentPhoneScope(threadId);
  if (!scope) throw new Error("The sending account changed.");
  const draft = read(scope);
  write(scope, { ...draft, text: [draft.text, words].filter((text) => text.trim()).join("\n\n") });
}

/**
 * What the person is writing in a thread, kept on the phone per Mac and thread as they type, so leaving the thread or
 * the app keeps it. A send empties it at once; Edit on a message that did not go, or one the queue refused, puts back what it took.
 */
export function useDraft(scope: string, threadId: string): [Draft, (update: (draft: Draft) => Draft) => void] {
  const [draft, setDraft] = useState(() => read(scope));
  const update = useCallback(
    (change: (draft: Draft) => Draft) => {
      // The saved draft is the one to change: an image or a send can land after the reader swiped back.
      if ((scope.startsWith("online:") || scope.startsWith("session:")) && currentPhoneScope(threadId) !== scope) return;
      const next = change(read(scope));
      write(scope, next);
      setDraft(next);
    },
    [scope, threadId],
  );
  return [draft, update];
}
