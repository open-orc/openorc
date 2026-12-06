import { attachmentName, quoteRuns } from "@openorc/client";
import { useContext, useRef, useState, type ReactNode } from "react";
import { isImagePath } from "../../../shared/image-paths";
import { FileText, GitFork } from "./icons";
import { MarkedText, MessageMarks, SkillHoverCard, useSkillHover } from "./MarkedText";
import { CopyMessage, MessageTime } from "./MessageActions";
import { ThreadImage } from "./ThreadImages";
import { IconButton, Tooltip } from "./ui";
import { HostedMessageAttachments } from "./HostedMessageAttachments";
import { useHostedConversation } from "./HostedConversationBoundary";
import { useMessageAuthor } from "../lib/thread-authors";
import { PromptAuthor } from "./ThreadVoice";
import { outbox, OutboxKey } from "../lib/outbox";
import { RewindButton } from "./Rewind";

/**
 * The user's message: who wrote it, in a cloud thread others are in, what they attached, then their words as the
 * composer drew them, the passages they quote set apart, then copy, fork, rewind and when. A badge, such as a reaction,
 * rests on the bubble. One sent from here that did not go says so under it, with Retry and Edit.
 */
export function UserMessage({
  id,
  runId,
  text,
  at,
  attachments,
  onFork,
  badge,
  failed,
}: {
  /** The message's id, which names its author. */
  id?: string | undefined;
  /** The run that recorded the message; one this window shows before the core recorded it has none, and nothing to rewind to. */
  runId?: string | undefined;
  text: string;
  at?: number | undefined;
  attachments?: string[] | undefined;
  onFork?: (() => void) | undefined;
  badge?: ReactNode;
  /** Why this message, sent from here, did not go. */
  failed?: string | undefined;
}) {
  const marks = useContext(MessageMarks);
  const hosted = useHostedConversation();
  const bubble = useRef<HTMLDivElement>(null);
  const skillHover = useSkillHover(bubble);
  const author = useMessageAuthor(id);
  return (
    <div className="group journal-message journal-prompt">
      <div className="journal-message-body grid gap-2">
        {author !== undefined ? <PromptAuthor person={author} /> : null}
        {attachments?.length ? <MessageAttachments hosted={hosted} paths={attachments} /> : null}
        <div ref={bubble} className="message-bubble text-prose whitespace-pre-wrap" onPointerMove={skillHover.onPointerMove} onPointerLeave={skillHover.onPointerLeave}>
          {quoteRuns(text).map((run, index) =>
            run.quote ? (
              <blockquote key={index} className="message-quote">
                <MarkedText text={run.text} commands={marks.commands} connectors={marks.connectors} />
              </blockquote>
            ) : (
              <MarkedText key={index} text={run.text} commands={marks.commands} connectors={marks.connectors} />
            ),
          )}
          {badge}
        </div>
        <SkillHoverCard mark={skillHover.hovered} commands={marks.commands} />
        {failed !== undefined && id ? (
          <NotSent id={id} reason={failed} />
        ) : (
          <div className="journal-message-actions">
            {text ? <CopyMessage text={text} /> : null}
            {onFork ? <ForkButton onFork={onFork} /> : null}
            <RewindButton id={id} runId={runId} />
            <MessageTime at={at} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Under a message that did not go: that it did not, with why on demand, then Retry, and Edit to put it back in the composer. */
function NotSent({ id, reason }: { id: string; reason: string }) {
  const key = useContext(OutboxKey);
  const [triedEdit, setTriedEdit] = useState(false);
  if (!key) return null;
  return (
    <div role="status" className="message-not-sent">
      {triedEdit ? (
        <span>{reason}</span>
      ) : (
        <Tooltip label={reason}>
          <span>Message not sent</span>
        </Tooltip>
      )}
      <button type="button" onClick={() => outbox.retry(key, id)}>
        Retry
      </button>
      <button
        type="button"
        onClick={() => {
          setTriedEdit(true);
          outbox.edit(key, id);
        }}
      >
        Edit
      </button>
    </div>
  );
}

function MessageAttachments({ hosted, paths }: { hosted: ReturnType<typeof useHostedConversation>; paths: string[] }) {
  if (hosted) return <HostedMessageAttachments thread={hosted} paths={paths} />;
  return (
    <div className="flex flex-wrap gap-2 justify-end">
      {paths.map((path) =>
        isImagePath(path) ? <ThreadImage key={path} src={`openorc-asset://attachments/${path.split("/").pop() ?? ""}`} alt="Attached image" compact /> : <AttachedFile key={path} path={path} />,
      )}
    </div>
  );
}

function ForkButton({ onFork }: { onFork: () => void }) {
  return (
    <IconButton size="md" onClick={() => onFork()} data-tip="Continue this conversation in a new thread" aria-label="Fork thread" className="message-action">
      <GitFork size={16} />
    </IconButton>
  );
}

/** An attachment with nothing to preview: the chip prints the name the user gave it and opens the file where it lives. */
function AttachedFile({ path }: { path: string }) {
  const name = attachmentName(path);
  return (
    <button type="button" onClick={() => window.openorc.revealFile(path)} data-tip={`Show in folder: ${path}`} className="attached-file">
      <FileText size={16} className="shrink-0 text-ink-4" />
      <span className="truncate">{name}</span>
    </button>
  );
}
