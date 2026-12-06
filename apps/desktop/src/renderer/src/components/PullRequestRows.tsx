import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import type { Project, PullRequestLabel, PullRequestNarrowing, PullRequestReview, PullRequestStateFilter, PullRequestSummary, ThreadSummary } from "@openorc/protocol";
import { tagsFor, relativeTime } from "@openorc/client";
import { Check, ExternalLink, GitBranch, Link2, MessageSquare } from "./icons";
import { ListGroupHeading } from "./ListGroupHeading";
import { OpenOrcMark } from "./OpenOrcMark";
import { ProjectLogo } from "./ProjectIconPicker";
import { LabelDot, PersonFace } from "./PullRequestPalette";
import { PullStateGlyph } from "./PullStateGlyph";
import { Button, Empty, IconButton, StatusDot } from "./ui";
import { cn } from "../lib/cn";
import { orclingById, useOrclings } from "../lib/orclings";
import { formatCount } from "../lib/project-activity";
import { draftAuthor, matchesPullRequest, pullRequestTone, pullRequestToneLabel, pullRow, readPullRequestAhead, type PullRow } from "../lib/pull-requests";
import { openThread } from "../lib/router";
import { core } from "../lib/rpc";
import { useSpaceRpc as useRpc } from "../lib/space-queries";
import { useCopy } from "../lib/use-copy";
import { useModelCatalog } from "../lib/use-model-catalog";
import "./pull-request-rows.css";

/** Who drafts a review in this thread, by the name the review page gives them. */
function useReviewerName() {
  const orclings = useOrclings();
  const models = useModelCatalog().data;
  return (thread: ThreadSummary) => orclingById(orclings, thread.orclingId)?.name ?? draftAuthor({ agent: thread.agent, model: thread.model }, models);
}

/** Where the pull request stands, as a dot and a word. A word that only names the state the tab already lists says nothing. */
function PullStatusCell({ row, tab }: { row: PullRow; tab: PullRequestStateFilter }) {
  if (row.status.kind === "word" && row.status.state === tab) return <span className="pull-row-status" />;
  if (row.status.kind === "reviewing")
    return (
      <span className="pull-row-status text-ink-3">
        <OpenOrcMark size={12} working className="text-ink-3" />
        <span className="truncate">{row.status.who} is reviewing</span>
      </span>
    );
  return (
    <span className={cn("pull-row-status", row.status.tone === "attention" ? "text-attention" : "text-ink-3")}>
      <StatusDot tone={row.status.tone} />
      <span className="truncate">{row.status.word}</span>
    </span>
  );
}

function PullMoveCell({ row, onOpen }: { row: PullRow; onOpen: () => void }) {
  const move = row.move;
  if (!move) return <span className="pull-row-move" />;
  const key = (label: string, onClick: () => void) => (
    <Button size="sm" onClick={onClick}>
      {label}
    </Button>
  );
  return (
    <span className="pull-row-move">
      {move.kind === "review" ? key("Review", onOpen) : null}
      {move.kind === "finish" ? key("Finish review", onOpen) : null}
      {move.kind === "open-thread" ? key("Open thread", () => openThread(move.threadId)) : null}
    </span>
  );
}

/** How long the pointer rests on a row before its pull request is read ahead: one passed over on the way down a list is not. */
const REST_MS = 80;

/** What a row listens for to have `read` under way by the time it is opened: the pointer resting on it, or the keyboard reaching it. */
function useReadAhead(read: () => void) {
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const leave = () => clearTimeout(resting.current);
  useEffect(() => leave, []);
  return {
    onPointerEnter: () => {
      leave();
      resting.current = setTimeout(read, REST_MS);
    },
    onPointerLeave: leave,
    onFocus: read,
  };
}

/**
 * One pull request on two lines: its state's glyph and title, over its number, author, branches and labels. Beside them,
 * each in a column the whole list shares, where it stands with the person as a dot and a word, its size, comments and
 * age, then the person's next move when it is theirs. Its link's actions take the age's place on hover.
 */
function PullRequestRow({ pull, row, tab, onOpen, onAhead }: { pull: PullRequestSummary; row: PullRow; tab: PullRequestStateFilter; onOpen: () => void; onAhead: () => void }) {
  const ahead = useReadAhead(onAhead);
  const tone = pullRequestTone(pull);
  const status = row.status.kind === "reviewing" ? `${row.status.who} is reviewing` : row.status.word;
  const comments = `${pull.comments} ${pull.comments === 1 ? "comment" : "comments"}`;
  return (
    <div className="pull-row-item">
      <button type="button" onClick={onOpen} {...ahead} className="pull-row" aria-label={`${pull.title}, #${pull.number}, ${status}, ${comments}`}>
        <span className="pull-row-mark" data-tip={pullRequestToneLabel[tone]}>
          <PullStateGlyph state={tone} size={15} />
        </span>
        <span className="pull-row-text">
          <span className="pull-row-title" data-tip={pull.title}>
            {pull.title}
          </span>
          <span className="pull-row-facts">
            <span className="tabular">#{pull.number}</span>
            <span className="pull-row-author">
              <PersonFace login={pull.author} size={16} />
              {pull.author}
            </span>
            <span className="pull-row-branch">
              <GitBranch size={13} aria-hidden="true" />
              <span className="truncate">
                {pull.headRefName} → {pull.baseRefName}
              </span>
            </span>
            <PullRequestLabels labels={pull.labels} />
          </span>
        </span>
        <PullStatusCell row={row} tab={tab} />
        <span className="pull-row-added">+{formatCount(pull.additions)}</span>
        <span className="pull-row-removed">−{formatCount(pull.deletions)}</span>
        {/* A column of its own, so the glyphs line up down the list; none is shown for no comments, as GitHub does. */}
        <span className="pull-row-comments" data-tip={pull.comments > 0 ? comments : undefined}>
          {pull.comments > 0 ? (
            <>
              <MessageSquare size={13} aria-hidden="true" />
              {pull.comments}
            </>
          ) : null}
        </span>
        <span className="pull-row-time">{relativeTime(pull.updatedAt)}</span>
      </button>
      <span className="pull-row-actions">
        <CopyLinkButton pull={pull} />
        <IconButton size="sm" className="hover:bg-surface-3" aria-label={`Open #${pull.number} in new tab`} data-tip="Open in new tab" onClick={() => window.openorc.openExternal(pull.url)}>
          <ExternalLink size={14} />
        </IconButton>
      </span>
      <PullMoveCell row={row} onOpen={onOpen} />
    </div>
  );
}

function CopyLinkButton({ pull }: { pull: PullRequestSummary }) {
  const [state, copy] = useCopy(pull.url);
  const tip = { idle: "Copy link", copied: "Link copied", error: "Couldn’t copy link" }[state];
  return (
    <IconButton size="sm" className="hover:bg-surface-3" aria-label={state === "idle" ? `Copy link to #${pull.number}` : tip} data-tip={tip} onClick={copy}>
      {state === "copied" ? <Check size={14} /> : <Link2 size={14} />}
    </IconButton>
  );
}

/** A row shows two labels, and how many more the pull request carries. */
const SHOWN_LABELS = 2;

/** Labels at the end of a row's facts: each its GitHub color as a dot beside its name. */
function PullRequestLabels({ labels }: { labels: PullRequestLabel[] }) {
  if (labels.length === 0) return null;
  const rest = labels.length - SHOWN_LABELS;
  return (
    <span className="pull-row-labels" data-tip={rest > 0 ? labels.map((label) => label.name).join(", ") : undefined}>
      {labels.slice(0, SHOWN_LABELS).map((label) => (
        <span key={label.name} className="pull-label" data-tip={label.description || undefined}>
          <LabelDot color={label.color} className="pull-label-dot" />
          <span className="truncate">{label.name}</span>
        </span>
      ))}
      {rest > 0 ? <span className="text-xs text-ink-4 tabular">+{rest}</span> : null}
    </span>
  );
}

type PullEntry = { pull: PullRequestSummary; row: PullRow };
/** Where a row's pull request opens: its own screen, or the panel the list stands in. */
type OpenPull = (projectId: string, number: number) => void;
export type ProjectPulls = { project: Project; rows: PullEntry[] | undefined; error: Error | null; loading: boolean; retry: () => void };

const listQuery = (project: Project, state: PullRequestStateFilter, narrowing: PullRequestNarrowing, enabled: boolean) => {
  const params = { projectId: project.id, state, ...narrowing };
  return { queryKey: ["pulls.list", params], queryFn: () => core.call("pulls.list", params), meta: { tags: tagsFor("pulls.list", params) }, enabled, retry: false };
};

const numbers = (pulls: PullRequestSummary[] | undefined) => new Set((pulls ?? []).map((pull) => pull.number));

/**
 * Every scoped project's pull requests in this view, each with its status and the person's move, theirs first. Beside the
 * view it asks which open pull requests want the person's review and which they opened, the draft reviews on this Mac,
 * and the threads that opened or review them.
 */
export function usePullEntries(scoped: Project[], state: PullRequestStateFilter, narrowing: PullRequestNarrowing, enabled: boolean) {
  const results = useQueries({ queries: scoped.map((project) => listQuery(project, state, narrowing, enabled)) });
  // Only an open pull request can want the person's move; a list of merged or closed ones asks nothing more.
  const moves = enabled && state !== "merged" && state !== "closed";
  const asked = useQueries({ queries: scoped.map((project) => listQuery(project, "open", { review: "awaiting_you_or_team" }, moves)) });
  const authored = useQueries({ queries: scoped.map((project) => listQuery(project, "open", { authors: ["@me"] }, moves)) });
  const threads = useRpc("threads.list", { projectIds: scoped.map((project) => project.id) }, { enabled: moves && scoped.length > 0 }).data ?? [];
  const open = scoped.flatMap((project, index) => (results[index]!.data ?? []).filter((pull) => pull.state === "open").map((pull) => ({ project, pull })));
  const reviews = useQueries({
    queries: open.map(({ project, pull }) => {
      const params = { projectId: project.id, number: pull.number };
      return { queryKey: ["pulls.review.get", params], queryFn: () => core.call("pulls.review.get", params), meta: { tags: tagsFor("pulls.review.get", params) } };
    }),
  });
  const reviewOf = new Map<string, PullRequestReview | null | undefined>(open.map(({ project, pull }, index) => [`${project.id}#${pull.number}`, reviews[index]!.data]));
  const reviewerName = useReviewerName();
  const working = (thread: ThreadSummary) => thread.activity === "running" || thread.activity === "waiting";

  const entries: ProjectPulls[] = scoped.map((project, index) => {
    const result = results[index]!;
    const askedOfYou = numbers(asked[index]!.data);
    const yours = numbers(authored[index]!.data);
    const rows = result.data?.map((pull) => {
      const review = reviewOf.get(`${project.id}#${pull.number}`);
      const reviewThread = review?.threadId ? threads.find((thread) => thread.id === review.threadId) : undefined;
      const opener = threads.find((thread) => thread.prUrl === pull.url && thread.id !== review?.threadId);
      const row = pullRow(pull, {
        askedOfYou: askedOfYou.has(pull.number),
        yours: yours.has(pull.number),
        draftComments: review?.comments.length ?? 0,
        reviewing: reviewThread && working(reviewThread) ? reviewerName(reviewThread) : null,
        restingThread: opener && opener.activity === "idle" ? opener.id : null,
      });
      return { pull, row };
    });
    const ordered = rows ? [...rows.filter(({ row }) => row.yourMove), ...rows.filter(({ row }) => !row.yourMove)] : undefined;
    return { project, rows: ordered, error: result.error, loading: result.isPending, retry: () => void result.refetch() };
  });
  return { reads: [...results, ...asked, ...authored], refreshing: results.some((result) => result.isFetching), entries };
}

/**
 * One project's pull requests. A list of several projects names each one as a
 * group that folds away like a task group, and keeps its failures to itself.
 */
function ProjectSection({ entry, query, tab, named, onOpen }: { entry: ProjectPulls; query: string; tab: PullRequestStateFilter; named: boolean; onOpen: OpenPull }) {
  const id = useId();
  const [collapsed, setCollapsed] = useState(false);
  const rows = (entry.rows ?? []).filter(({ pull }) => matchesPullRequest(pull, query));
  let body: ReactNode = rows.map(({ pull, row }) => (
    <PullRequestRow key={pull.number} pull={pull} row={row} tab={tab} onOpen={() => onOpen(entry.project.id, pull.number)} onAhead={() => readPullRequestAhead(entry.project.id, pull.number)} />
  ));
  if (entry.error) {
    body = (
      <p className="pull-group-note">
        {entry.error.message}{" "}
        <button type="button" className="underline hover:text-ink" onClick={entry.retry}>
          Retry
        </button>
      </p>
    );
  } else if (entry.loading) body = <p className="pull-group-note">Loading…</p>;
  else if (rows.length === 0) body = null;
  if (named && !body) return null;
  const waiting = rows.filter(({ row }) => row.yourMove).length;
  const count = waiting ? { value: waiting, label: `${waiting} waiting on you`, waiting: true } : null;
  return (
    <section aria-label={`${entry.project.name} pull requests`} className="list-group">
      {named ? (
        <ListGroupHeading
          id={`${id}-heading`}
          controls={`${id}-pulls`}
          collapsed={collapsed}
          onToggle={() => setCollapsed((current) => !current)}
          icon={<ProjectLogo project={entry.project} />}
          label={entry.project.name}
          count={count}
        />
      ) : null}
      <div id={`${id}-pulls`} className="pull-group-rows" hidden={collapsed}>
        {body}
      </div>
    </section>
  );
}

/** Why the list is empty before any project is asked, or null when it can load. */
export function pullRequestsUnavailable(input: { ghInstalled: boolean | undefined; projects: Project[] }): { title: string; body: string } | null {
  if (input.ghInstalled === false) return { title: "GitHub CLI not found", body: "Pull requests load through gh. Install it, then sign in with gh auth login." };
  if (input.projects.length === 0) return { title: "No GitHub projects", body: "Add a project whose remote is on GitHub." };
  return null;
}

/**
 * The pull requests of each project, under the project's name when there are several, or why there are none to show.
 * `query` keeps the rows a search matches, `tab` is the state they are listed under, `empty` stands in when none is left,
 * and `onOpen` opens a row's pull request.
 */
export function PullRequestRows({
  loading,
  reason,
  entries,
  query,
  tab,
  empty,
  onOpen,
}: {
  loading: boolean;
  reason: { title: string; body: string } | null;
  entries: ProjectPulls[];
  query: string;
  tab: PullRequestStateFilter;
  empty: ReactNode;
  onOpen: OpenPull;
}) {
  if (loading) return <div className="document-skeleton" aria-label="Loading pull requests" />;
  if (reason) return <Empty title={reason.title}>{reason.body}</Empty>;
  const only = entries.length === 1 ? entries[0]! : null;
  if (only?.error)
    return (
      <Empty title="Pull requests couldn’t load" action={<Button onClick={only.retry}>Try again</Button>}>
        {only.error.message}
      </Empty>
    );
  const settled = entries.length > 0 && entries.every((entry) => entry.rows || entry.error);
  const nothing = settled && entries.every((entry) => !entry.error && !(entry.rows ?? []).some(({ pull }) => matchesPullRequest(pull, query)));
  if (nothing) return empty;
  return (
    <div className="pull-list">
      {entries.map((entry) => (
        <ProjectSection key={entry.project.id} entry={entry} query={query} tab={tab} named={entries.length > 1} onOpen={onOpen} />
      ))}
    </div>
  );
}
