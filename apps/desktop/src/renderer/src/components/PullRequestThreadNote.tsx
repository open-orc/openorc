import { useState } from "react";
import { relativeTime } from "@openorc/client";
import { reviewCommentLines, type PullRequestThread } from "@openorc/protocol";
import { ChevronRight, ExternalLink } from "./icons";
import { PullRequestFace } from "./PullRequestFace";
import { PullRequestText } from "./PullRequestText";
import { IconButton } from "./ui";
import { cn } from "../lib/cn";
import { excerpt } from "../lib/pull-request-activity";

/** Where a conversation is, when that isn't the one line it stands under. */
function place(thread: PullRequestThread): string | null {
  if (thread.outdated) return thread.originalLine === null ? "Outdated" : `Outdated · line ${thread.originalLine}`;
  if (thread.line === null) return "On the file";
  return thread.startLine === null ? null : `Lines ${reviewCommentLines(thread)}`;
}

/** What a conversation says of itself beside its first words: that it is settled, and where it is when that isn't the line it stands under. */
function standing(thread: PullRequestThread): string {
  return [thread.resolved ? "Resolved" : null, place(thread)].filter(Boolean).join(" · ");
}

/**
 * A conversation already on GitHub, where it stands in the changes: who said what, oldest first. One that is settled,
 * resolved or about lines that have changed since, folds to its first words. Answering happens on GitHub, which its
 * corner opens.
 */
export function PullRequestThreadNote({ projectId, thread, faces, named = false }: { projectId: string; thread: PullRequestThread; faces: Record<string, string>; named?: boolean }) {
  const folds = thread.resolved || thread.outdated;
  const [open, setOpen] = useState(!folds);
  const first = thread.comments[0]!;
  const words = standing(thread);
  return (
    <div className="pull-thread">
      {named ? <p className="pull-thread-path">{thread.path}</p> : null}
      {folds ? (
        <button type="button" className="pull-thread-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight size={13} className={cn("shrink-0 transition-transform", open && "rotate-90")} />
          <span className="shrink-0 text-ink-2">{words}</span>
          {open ? null : (
            <span className="truncate">
              {first.author}: {excerpt(first.body)}
            </span>
          )}
        </button>
      ) : null}
      {open
        ? thread.comments.map((comment, index) => (
            <div key={comment.id}>
              <div className="pull-thread-who">
                <PullRequestFace projectId={projectId} login={comment.author} size={18} picture={faces[comment.author]} />
                <span className="text-ink">{comment.author}</span>
                <span className="tabular">{relativeTime(comment.createdAt)}</span>
                {index === 0 ? (
                  <span className="ml-auto flex min-w-0 items-center gap-1">
                    {words && !folds ? <span className="truncate">{words}</span> : null}
                    <IconButton size="sm" aria-label="Open the conversation on GitHub" data-tip="Open on GitHub" onClick={() => window.openorc.openExternal(first.url)}>
                      <ExternalLink size={13} />
                    </IconButton>
                  </span>
                ) : null}
              </div>
              <div className="pull-thread-body">
                <PullRequestText projectId={projectId}>{comment.body}</PullRequestText>
              </div>
            </div>
          ))
        : null}
    </div>
  );
}
