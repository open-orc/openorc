import { lazy, Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import type { PullRequestDetail, PullRequestReview } from "@openorc/protocol";
import type { CommentDraft } from "./DiffView";
import { ExternalLink, RefreshCw } from "./icons";
import { PullRequestOverview } from "./PullRequestOverview";
import { PullRequestReviewBar } from "./PullRequestReviewBar";
import { ThreadMedia } from "./ThreadImages";
import { Button, Empty, IconButton, Tooltip } from "./ui";
import { invalidateTags, useRpc, useRpcMutation } from "../lib/client";
import { cn } from "../lib/cn";
import { useOrclings } from "../lib/orclings";
import { diffComment, draftAuthor } from "../lib/pull-requests";
import { useModelCatalog } from "../lib/use-model-catalog";
import "./pull-request-page.css";

const DiffView = lazy(() => import("./DiffView").then((m) => ({ default: m.DiffView })));

type Diff = { data: { patch: string } | undefined; error: Error | null; refetch: () => unknown };

/** What stands under the files' name while there are no files to list: they are loading, couldn't load, or there are none. */
function FilesNote({ diff }: { diff: Diff }) {
  if (diff.error) {
    return (
      <p role="alert" className="pull-files-note text-ink-3">
        The changes couldn’t load. {diff.error.message}
        <Button size="sm" onClick={() => void diff.refetch()}>
          Try again
        </Button>
      </p>
    );
  }
  if (!diff.data) return <div className="pull-files-loading" aria-label="Loading changes" />;
  return diff.data.patch.trim() ? null : <p className="pull-files-note text-ink-4">This pull request changes no files.</p>;
}

/**
 * What scrolls as a whole: the pull request's heading, description, activity and standing, then its files with the
 * draft review's comments on them. A comment is on the commit whose diff it was started on, even when the diff
 * refreshes to newer commits while it is being written.
 */
function PullRequestSheet({ projectId, pull, review }: { projectId: string; pull: PullRequestDetail; review: PullRequestReview | null }) {
  const key = { projectId, number: pull.number };
  const diff = useRpc("pulls.diff", key);
  const models = useModelCatalog();
  const orclings = useOrclings();
  const addComment = useRpcMutation("pulls.review.comment");
  const removeComment = useRpcMutation("pulls.review.removeComment");
  const [draft, setDraft] = useState<{ location: CommentDraft; commitId: string } | null>(null);
  const files = useRef<HTMLHeadingElement>(null);
  const drafts = review?.comments;
  const comments = useMemo(() => (drafts ?? []).map(diffComment), [drafts]);
  const authors = new Map((drafts ?? []).map((comment) => [comment.id, draftAuthor(comment.author, models.data, orclings)]));
  const error = addComment.error ?? removeComment.error;
  const headSha = diff.data?.headSha;
  const submitDraft = (body: string) => {
    if (!draft) return;
    const { path, startLine, startSide, line, side, lineText } = draft.location;
    addComment.mutate({ ...key, commitId: draft.commitId, path, startLine, startSide, line, side, lineText, body }, { onSuccess: () => setDraft(null) });
  };

  const lead: ReactNode = (
    <div className="pull-lead">
      <PullRequestOverview projectId={projectId} pull={pull} review={review} onShowFiles={() => files.current?.scrollIntoView({ block: "start", behavior: "smooth" })} />
      <h2 ref={files} className="pull-files-name">
        Files changed <span className="text-ink-4 tabular">{pull.changedFiles}</span>
      </h2>
      <FilesNote diff={diff} />
    </div>
  );
  return (
    <ThreadMedia scopeKey={`pull:${projectId}:${pull.number}`}>
      <div className="pull-page">
        <Suspense fallback={<div className="h-full overflow-auto">{lead}</div>}>
          <DiffView
            patch={diff.data?.patch ?? ""}
            lead={lead}
            comments={comments}
            commentRanges
            draft={draft?.location ?? null}
            onRequestComment={headSha ? (location) => setDraft({ location, commitId: headSha }) : undefined}
            onSubmitDraft={submitDraft}
            onCancelDraft={() => setDraft(null)}
            onRemoveComment={(id) => removeComment.mutate({ ...key, id })}
            commentState={(id) => ({ label: "draft", author: authors.get(id) ?? "You", removeDisabled: removeComment.isPending })}
          />
        </Suspense>
      </div>
      {error ? (
        <p role="alert" className="pull-edge shrink-0 py-2 text-sm text-bad break-words">
          {error.message}
        </p>
      ) : null}
    </ThreadMedia>
  );
}

/**
 * One pull request, wherever it is shown: what it is and where it stands, its changes, the reviewer who drafts the
 * review, and the draft itself. Nothing reaches GitHub until you submit.
 */
export function PullRequestPage({ projectId, number }: { projectId: string; number: number }) {
  const pull = useRpc("pulls.get", { projectId, number });
  const review = useRpc("pulls.review.get", { projectId, number });
  if (pull.error) {
    return (
      <Empty title="This pull request couldn’t load" action={<Button onClick={() => void pull.refetch()}>Try again</Button>}>
        {pull.error.message}
      </Empty>
    );
  }
  if (!pull.data) return <div className="document-skeleton" aria-label="Loading pull request" />;
  return (
    <>
      <PullRequestSheet projectId={projectId} pull={pull.data} review={review.data ?? null} />
      <PullRequestReviewBar projectId={projectId} pull={pull.data} review={review.data ?? null} />
    </>
  );
}

/** What the bar over a pull request offers: its page on GitHub, and a fresh read of it. */
export function PullRequestActions({ projectId, number }: { projectId: string; number: number }) {
  const pull = useRpc("pulls.get", { projectId, number });
  const url = pull.data?.url;
  return (
    <>
      {url ? (
        <Tooltip label="Open on GitHub">
          <IconButton aria-label="Open on GitHub" onClick={() => window.openorc.openExternal(url)}>
            <ExternalLink size={15} />
          </IconButton>
        </Tooltip>
      ) : null}
      <Tooltip label="Refresh">
        <IconButton aria-label="Refresh pull request" onClick={() => invalidateTags(["pulls", "pull-reviews"], { immediate: true })}>
          <RefreshCw size={15} className={cn(pull.isFetching && "animate-spin")} />
        </IconButton>
      </Tooltip>
    </>
  );
}
