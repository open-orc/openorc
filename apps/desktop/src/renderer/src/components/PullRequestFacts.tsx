import { useState, type ReactNode } from "react";
import type { PullRequestActivity, PullRequestCheck, PullRequestCheckState, PullRequestDetail, PullRequestReview, PullRequestReviewerVerdict } from "@openorc/protocol";
import { Check, ChevronRight, Minus, X } from "./icons";
import { PullRequestFace } from "./PullRequestFace";
import { LabelDot } from "./PullRequestPalette";
import { PullRequestReviewer } from "./PullRequestReviewer";
import { WorkingMark } from "./StateMark";
import { cn } from "../lib/cn";
import { checkDuration, checksSummary, orderedChecks, reviewerWords, type ChecksTone } from "../lib/pull-request-activity";

/** One fact about the pull request: its name over what it holds. */
function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="pull-fact" aria-label={name}>
      <h2 className="pull-fact-name">{name}</h2>
      {children}
    </section>
  );
}

const checkTone: Record<PullRequestCheckState, ChecksTone> = { passed: "ok", failed: "bad", running: "live", skipped: "muted", cancelled: "muted" };
const checkStateLabel: Record<PullRequestCheckState, string> = { passed: "Passed", failed: "Failed", running: "Running", skipped: "Skipped", cancelled: "Cancelled" };

/** How a check, or all of them, stands, as one small mark. */
function CheckMark({ tone }: { tone: ChecksTone }) {
  if (tone === "live") return <WorkingMark size={14} />;
  if (tone === "ok") return <Check size={14} className="text-ok" />;
  if (tone === "bad") return <X size={14} className="text-bad" />;
  return <Minus size={14} className="text-ink-4" />;
}

function CheckRow({ check }: { check: PullRequestCheck }) {
  const row = (
    <>
      <span className="pull-fact-mark">
        <CheckMark tone={checkTone[check.state]} />
      </span>
      <span className="min-w-0 truncate">{check.name}</span>
      <span className="pull-fact-end text-ink-4">{check.durationMs !== null && check.state !== "skipped" ? checkDuration(check.durationMs) : checkStateLabel[check.state]}</span>
    </>
  );
  const tip = check.workflow ? `${check.workflow} · ${check.name}` : check.name;
  return (
    <li>
      {check.url ? (
        <button type="button" className="pull-fact-row pull-fact-press" data-tip={tip} onClick={() => window.openorc.openExternal(check.url!)}>
          {row}
        </button>
      ) : (
        <div className="pull-fact-row" data-tip={tip}>
          {row}
        </div>
      )}
    </li>
  );
}

/**
 * The checks on the newest commit: how they stand together, opening to each one. They open themselves while one has
 * failed or still runs. An open pull request also says whether it merges cleanly.
 */
function Checks({ checks, pull, mergeable }: { checks: PullRequestCheck[]; pull: PullRequestDetail; mergeable: boolean | null }) {
  const summary = checksSummary(checks);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? (summary?.tone === "bad" || summary?.tone === "live");
  const conflicts = pull.state === "open" && mergeable === false;
  if (!summary && !conflicts) return null;
  return (
    <Fact name="Checks">
      {summary ? (
        <button type="button" className="pull-fact-row pull-fact-press" aria-expanded={open} onClick={() => setChosen(!open)}>
          <span className="pull-fact-mark">
            <CheckMark tone={summary.tone} />
          </span>
          <span className="min-w-0 truncate text-ink">{summary.words}</span>
          <span className="pull-fact-end text-ink-4">
            <ChevronRight size={13} className={cn("transition-transform", open && "rotate-90")} />
          </span>
        </button>
      ) : null}
      {summary && open ? (
        <div className="pull-fact-opened">
          <ul>
            {orderedChecks(checks).map((check) => (
              <CheckRow key={`${check.workflow ?? ""}:${check.name}`} check={check} />
            ))}
          </ul>
        </div>
      ) : null}
      {conflicts ? (
        <div className="pull-fact-row">
          <span className="pull-fact-mark">
            <CheckMark tone="bad" />
          </span>
          <span className="min-w-0 truncate text-ink">Conflicts with {pull.baseRefName}</span>
        </div>
      ) : null}
    </Fact>
  );
}

/** A verdict that settles something takes its tone; a comment, a dismissal and a review still awaited stay quiet. */
const verdictTone: Partial<Record<NonNullable<PullRequestReviewerVerdict["verdict"]>, string>> = { approved: "text-ok", changes_requested: "text-warn" };

function Reviewers({ projectId, reviewers, faces }: { projectId: string; reviewers: PullRequestReviewerVerdict[]; faces: Record<string, string> }) {
  if (reviewers.length === 0) return null;
  return (
    <Fact name="Reviewers">
      <ul>
        {reviewers.map((reviewer) => (
          <li key={reviewer.login} className="pull-fact-row">
            <span className="pull-fact-mark">
              <PullRequestFace projectId={projectId} login={reviewer.login} size={18} picture={faces[reviewer.login]} />
            </span>
            <span className="min-w-0 truncate text-ink">{reviewer.login}</span>
            <span className={cn("pull-fact-end", (reviewer.verdict && verdictTone[reviewer.verdict]) ?? "text-ink-4")}>{reviewerWords[reviewer.verdict ?? "awaited"]}</span>
          </li>
        ))}
      </ul>
    </Fact>
  );
}

function People({ projectId, name, logins, faces }: { projectId: string; name: string; logins: string[]; faces: Record<string, string> }) {
  if (logins.length === 0) return null;
  return (
    <Fact name={name}>
      <ul>
        {logins.map((login) => (
          <li key={login} className="pull-fact-row">
            <span className="pull-fact-mark">
              <PullRequestFace projectId={projectId} login={login} size={18} picture={faces[login]} />
            </span>
            <span className="min-w-0 truncate text-ink">{login}</span>
          </li>
        ))}
      </ul>
    </Fact>
  );
}

function Labels({ pull }: { pull: PullRequestDetail }) {
  if (pull.labels.length === 0) return null;
  return (
    <Fact name="Labels">
      <ul className="pull-fact-labels">
        {pull.labels.map((label) => (
          <li key={label.name} className="pull-fact-label" data-tip={label.description || undefined}>
            <LabelDot color={label.color} className="pull-fact-label-dot" />
            <span className="truncate text-ink">{label.name}</span>
          </li>
        ))}
      </ul>
    </Fact>
  );
}

/**
 * Beside the pull request's description: who drafts your review, then where the pull request stands on GitHub. Only
 * what it has is listed, so one with no labels has no Labels.
 */
export function PullRequestFacts({ projectId, pull, review, activity }: { projectId: string; pull: PullRequestDetail; review: PullRequestReview | null; activity: PullRequestActivity | undefined }) {
  return (
    <aside className="pull-facts" aria-label="Review and status">
      <Fact name="Review">
        <PullRequestReviewer projectId={projectId} pull={pull} review={review} />
      </Fact>
      {activity ? (
        <>
          <Checks checks={activity.checks} pull={pull} mergeable={activity.mergeable} />
          <Reviewers projectId={projectId} reviewers={activity.reviewers} faces={activity.faces} />
          <People projectId={projectId} name="Assignees" logins={activity.assignees} faces={activity.faces} />
          <Labels pull={pull} />
          {activity.milestone ? (
            <Fact name="Milestone">
              <p className="pull-fact-row">
                <span className="min-w-0 truncate text-ink">{activity.milestone}</span>
              </p>
            </Fact>
          ) : null}
        </>
      ) : null}
    </aside>
  );
}
