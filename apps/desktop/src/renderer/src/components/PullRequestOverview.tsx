import { useLayoutEffect, useRef, useState } from "react";
import { relativeTime } from "@openorc/client";
import type { PullRequestActivity as PullRequestActivityData, PullRequestDetail, PullRequestReview } from "@openorc/protocol";
import { GitBranch } from "./icons";
import { PullRequestActivity } from "./PullRequestActivity";
import { PullRequestFace } from "./PullRequestFace";
import { PullRequestFacts } from "./PullRequestFacts";
import { PullRequestText } from "./PullRequestText";
import { PullStateGlyph } from "./PullStateGlyph";
import { Badge, Button, TextButton } from "./ui";
import { useRpc } from "../lib/client";
import { cn } from "../lib/cn";
import { pullRequestTone, pullRequestToneLabel, reviewDecisionLabel } from "../lib/pull-requests";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The pull request's title over one line of where it stands: its state, drawn as its row draws it, who opened it,
 * the branches, its size, which jumps to the files, and the review decision while it is still open.
 */
function PullRequestHeading({ projectId, pull, activity, onShowFiles }: { projectId: string; pull: PullRequestDetail; activity: PullRequestActivityData | undefined; onShowFiles: () => void }) {
  const commits = activity?.commits.length;
  const tone = pullRequestTone(pull);
  const decision = pull.state === "open" && pull.reviewDecision ? reviewDecisionLabel[pull.reviewDecision] : null;
  return (
    <header className="pull-heading">
      <h1 className="text-title-sm text-ink break-words">
        {pull.title} <span className="text-ink-4">#{pull.number}</span>
      </h1>
      <p className="pull-heading-facts">
        <span className="pull-heading-fact text-ink-2">
          <PullStateGlyph state={tone} /> {pullRequestToneLabel[tone]}
        </span>
        <span className="pull-heading-fact text-ink-2">
          <PullRequestFace projectId={projectId} login={pull.author} size={18} picture={activity?.faces[pull.author]} /> {pull.author}
        </span>
        <span className="pull-heading-fact min-w-0">
          <GitBranch size={14} className="shrink-0 text-ink-4" />
          <span className="truncate font-mono text-ink-2">{pull.headRefName}</span>
          <span className="text-ink-4">into</span>
          <span className="truncate font-mono text-ink-2">{pull.baseRefName}</span>
        </span>
        <TextButton tone="muted" className="pull-heading-fact tabular" onClick={onShowFiles}>
          {commits !== undefined ? `${plural(commits, "commit")}, ` : null}
          {plural(pull.changedFiles, "file")}
          <span className="font-mono">
            <span className="text-ok">+{pull.additions}</span> <span className="text-bad">-{pull.deletions}</span>
          </span>
        </TextButton>
        <span className="text-ink-4">updated {relativeTime(pull.updatedAt)}</span>
        {decision ? <Badge tone={decision.tone}>{decision.label}</Badge> : null}
      </p>
    </header>
  );
}

/** How much of a long description shows before it is asked for, and how far past that one must run to be cut. */
const DESCRIPTION_SHOWN = 360;
const DESCRIPTION_SLACK = 160;

/**
 * What the author wrote of the pull request, set as a reply is. A long one shows its start and fades, so the activity
 * and the files stay a glance away; Show more opens the rest.
 */
function Description({ projectId, body }: { projectId: string; body: string }) {
  const words = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [open, setOpen] = useState(false);
  const written = body.trim().length > 0;
  // A description written after the page opened is measured too: its words only exist once there are some.
  useLayoutEffect(() => {
    const node = words.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [written]);
  if (!written) return <p className="text-base text-ink-4">No description.</p>;
  const long = height > DESCRIPTION_SHOWN + DESCRIPTION_SLACK;
  return (
    <>
      <div className={cn("pull-description", long && !open && "pull-description-cut")} style={long ? { maxHeight: open ? height : DESCRIPTION_SHOWN } : undefined}>
        <div ref={words}>
          <PullRequestText projectId={projectId}>{body}</PullRequestText>
        </div>
      </div>
      {long ? (
        <Button size="sm" className="mt-3" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </Button>
      ) : null}
    </>
  );
}

/**
 * Everything about a pull request above its files: the heading, then the description and what has happened since
 * beside a column of who reviews it and where it stands on GitHub.
 */
export function PullRequestOverview({ projectId, pull, review, onShowFiles }: { projectId: string; pull: PullRequestDetail; review: PullRequestReview | null; onShowFiles: () => void }) {
  const activity = useRpc("pulls.activity", { projectId, number: pull.number });
  return (
    <div className="pull-overview">
      <PullRequestHeading projectId={projectId} pull={pull} activity={activity.data} onShowFiles={onShowFiles} />
      <div className="pull-overview-grid">
        <PullRequestFacts projectId={projectId} pull={pull} review={review} activity={activity.data} />
        <div className="pull-overview-main">
          <Description projectId={projectId} body={pull.body} />
          {activity.data ? <PullRequestActivity projectId={projectId} pull={pull} activity={activity.data} /> : null}
          {activity.error ? (
            <p role="alert" className="pull-section flex flex-wrap items-center gap-3 text-sm text-ink-3">
              Activity couldn’t load. {activity.error.message}
              <Button size="sm" onClick={() => void activity.refetch()}>
                Try again
              </Button>
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
