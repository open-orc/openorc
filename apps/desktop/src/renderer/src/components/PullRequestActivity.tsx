import { useState, type ReactNode } from "react";
import { relativeTime, shortSha } from "@openorc/client";
import type { PullRequestActivity as Activity, PullRequestCommit, PullRequestDetail } from "@openorc/protocol";
import { ChevronRight, GitCommitHorizontal } from "./icons";
import { PullRequestFace } from "./PullRequestFace";
import { PullStateGlyph } from "./PullStateGlyph";
import { PullRequestText } from "./PullRequestText";
import { cn } from "../lib/cn";
import { activityEntries, excerpt, verdictWords, type ActivityEntry } from "../lib/pull-request-activity";

const verdictTone: Partial<Record<Extract<ActivityEntry, { kind: "review" }>["verdict"], string>> = { approved: "text-ok", changes_requested: "text-warn" };

/** What an entry's line leads with: the person's face, or the glyph of what happened. */
function EntryMark({ entry, projectId, picture }: { entry: ActivityEntry; projectId: string; picture: string | undefined }) {
  if (entry.kind === "commits") return <GitCommitHorizontal size={16} className="text-ink-4" />;
  if (entry.kind === "merged") return <PullStateGlyph state="merged" size={16} />;
  return <PullRequestFace projectId={projectId} login={entry.who} size={18} picture={picture} />;
}

/** What the person did, in the third ink; a verdict that moves the pull request takes its tone. */
function entryVerb(entry: ActivityEntry, base: string): ReactNode {
  if (entry.kind === "commits") return `added ${entry.commits.length} commit${entry.commits.length === 1 ? "" : "s"}`;
  if (entry.kind === "merged") return `merged this into ${base}`;
  if (entry.kind === "comment") return "commented";
  return <span className={verdictTone[entry.verdict]}>{verdictWords[entry.verdict]}</span>;
}

/** A hint of what the line opens to: the newest commit's headline, or the first thing written. */
function entryHint(entry: ActivityEntry): string {
  if (entry.kind === "commits") return entry.commits.at(-1)!.headline;
  return entry.kind === "merged" ? "" : excerpt(entry.body);
}

function Commits({ commits, pullUrl }: { commits: PullRequestCommit[]; pullUrl: string }) {
  return (
    <ul className="pull-commits">
      {commits.map((commit) => (
        <li key={commit.sha}>
          <button type="button" className="pull-commit" onClick={() => window.openorc.openExternal(`${pullUrl}/commits/${commit.sha}`)}>
            <span className="font-mono text-ink-4">{shortSha(commit.sha)}</span>
            <span className="min-w-0 truncate text-ink-2">{commit.headline}</span>
            <span className="pull-activity-time">{relativeTime(commit.committedAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What a line opens to, on a piece under its words: the commits one by one, or what was written. */
function EntryBody({ entry, projectId, pullUrl }: { entry: ActivityEntry; projectId: string; pullUrl: string }) {
  if (entry.kind === "commits") return <Commits commits={entry.commits} pullUrl={pullUrl} />;
  if (entry.kind === "merged") return null;
  return (
    <div className="pull-activity-piece surface-card">
      <PullRequestText projectId={projectId}>{entry.body}</PullRequestText>
    </div>
  );
}

function ActivityLine({ entry, projectId, pull, picture }: { entry: ActivityEntry; projectId: string; pull: PullRequestDetail; picture: string | undefined }) {
  const [open, setOpen] = useState(false);
  const hint = entryHint(entry);
  const opens = entry.kind === "commits" || hint !== "";
  const line = (
    <>
      <span className="pull-activity-mark">
        <EntryMark entry={entry} projectId={projectId} picture={picture} />
      </span>
      <span className="pull-activity-words">
        <span className="text-ink">{entry.who ?? "Someone"}</span> {entryVerb(entry, pull.baseRefName)}
        {hint && !open ? <span className="pull-activity-hint">{hint}</span> : null}
      </span>
      <span className="pull-activity-time">{relativeTime(entry.at)}</span>
      <span className="pull-activity-fold">{opens ? <ChevronRight size={13} className={cn("transition-transform", open && "rotate-90")} /> : null}</span>
    </>
  );
  return (
    <li>
      {opens ? (
        <button type="button" className="pull-activity-line" aria-expanded={open} onClick={() => setOpen(!open)}>
          {line}
        </button>
      ) : (
        <div className="pull-activity-line">{line}</div>
      )}
      {open ? (
        <div className="pull-activity-body">
          <div className="pull-activity-opened">
            <EntryBody entry={entry} projectId={projectId} pullUrl={pull.url} />
          </div>
        </div>
      ) : null}
    </li>
  );
}

/**
 * What has happened on the pull request since it was opened, oldest first, a line for each: a run of commits, a
 * comment, a review, its merge. A line opens to what it holds.
 */
export function PullRequestActivity({ projectId, pull, activity }: { projectId: string; pull: PullRequestDetail; activity: Activity }) {
  const entries = activityEntries(activity);
  if (entries.length === 0) return null;
  return (
    <section className="pull-section" aria-label="Activity">
      <h2 className="pull-section-name">Activity</h2>
      <ul className="pull-activity">
        {entries.map((entry) => (
          <ActivityLine key={`${entry.kind}:${entry.id}`} entry={entry} projectId={projectId} pull={pull} picture={entry.who ? activity.faces[entry.who] : undefined} />
        ))}
      </ul>
    </section>
  );
}
