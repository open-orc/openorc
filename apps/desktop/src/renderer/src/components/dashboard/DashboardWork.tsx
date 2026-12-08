import { threadHeadline, threadMarkMotion, threadStateMark, useTicking, waitingAsks, workTiming, workTurns, type RunTranscript, type WaitingAsk } from "@openorc/client";
import { DEFAULT_CLAUDE_ACCOUNT, isHarnessId, type ThreadSummary } from "@openorc/protocol";
import type { ReactNode } from "react";
import { useRpc, useRun } from "../../lib/client";
import { askLine, elapsedWords, wholeCommand } from "../../lib/dashboard";
import { openThread } from "../../lib/router";
import { useAskAnswer } from "../ask-answer";
import { HarnessLogo } from "../HarnessLogo";
import { StateMark } from "../StateMark";
import { Button } from "../ui";
import { SectionHead } from "./DashboardParts";

/** A thread's mark at the size of a dashboard row, moving as it does in the sidebar. */
function ThreadMark({ thread, run }: { thread: ThreadSummary; run: RunTranscript | undefined }) {
  const mark = threadStateMark({ ...thread, prUrl: null }, { run });
  return <StateMark motion={threadMarkMotion(mark?.kind ?? "working")} size={18} label={mark?.label} className="dash-row-mark" />;
}

interface ThreadRowProps {
  thread: ThreadSummary;
  run: RunTranscript | undefined;
  line: ReactNode;
  /** The line is shown whole, on as many lines as it takes, never cut. */
  whole?: boolean;
  error?: string | null;
  children: ReactNode;
}

/**
 * A thread as a row: its mark, its name over one line about it, and the row's end. The mark and words open the thread;
 * the end holds what the row adds, and its own controls.
 */
function ThreadRow({ thread, run, line, whole, error, children }: ThreadRowProps) {
  return (
    <div className="dash-row">
      <button type="button" className="dash-row-main focus-ring" onClick={() => openThread(thread.id)}>
        <ThreadMark thread={thread} run={run} />
        <span className="dash-row-text">
          <span className="dash-row-title">{thread.title}</span>
          <span className="dash-row-line" data-whole={whole || undefined} data-bad={error ? true : undefined}>
            {error ?? line}
          </span>
        </span>
      </button>
      <span className="dash-row-end">{children}</span>
    </div>
  );
}

/** What the button of a row answered in its thread says: a question is answered, an approval reviewed. */
function threadAction(ask: WaitingAsk | undefined): string {
  if (!ask) return "Open";
  return ask.block.approvalKind === "user_input" ? "Answer" : "Review";
}

/**
 * A thread that waits on the person, with what it asks. An approval of the person's own thread is answered here when
 * the row shows all of what it allows: one short command and the agent's reason for it. A question, a longer or other
 * request, and an ask of a thread someone else owns are answered in the thread, where the whole of it shows.
 */
function WaitingRow({ thread }: { thread: ThreadSummary }) {
  const run = useRun(thread.liveRunId ?? undefined);
  const ask = waitingAsks(run)[0];
  const command = ask && ask.block.approvalKind !== "user_input" && !thread.owner ? wholeCommand(ask.block) : null;
  if (ask && command !== null) return <ApprovalRow thread={thread} run={run} ask={ask} command={command} />;
  return (
    <ThreadRow thread={thread} run={run} line={ask ? askLine(ask.block) : (threadHeadline(thread, run)?.text ?? "Needs you")}>
      <Button size="sm" variant="primary" onClick={() => openThread(thread.id)}>
        {threadAction(ask)}
      </Button>
    </ThreadRow>
  );
}

/**
 * A waiting approval's row, with all of what it allows: the agent's reason for the request when it gives one, as the
 * thread leads with it, then the whole command. A refused answer reads on the row's own line.
 */
function ApprovalRow({ thread, run, ask, command }: { thread: ThreadSummary; run: RunTranscript | undefined; ask: WaitingAsk; command: string }) {
  const reply = useAskAnswer(ask.runId, ask.block.approvalId);
  const off = reply.pending || Boolean(reply.blocked);
  const tip = reply.blocked ?? undefined;
  const reason = ask.block.reason?.trim();
  const line = (
    <>
      {reason ? <span className="dash-reason">{reason}</span> : null}
      Wants to run <code className="dash-command">{command}</code>
    </>
  );
  return (
    <ThreadRow thread={thread} run={run} line={line} whole error={reply.error}>
      <Button size="sm" disabled={off} data-tip={tip} onClick={() => reply.answer("deny")}>
        Deny
      </Button>
      <Button size="sm" variant="primary" disabled={off} data-tip={tip} onClick={() => reply.answer("allow")}>
        Allow once
      </Button>
    </ThreadRow>
  );
}

/** How long a turn has run, counted while it shows. */
function Elapsed({ since }: { since: number }) {
  const now = useTicking(true);
  return <span className="dash-time tabular">{elapsedWords(now - since)}</span>;
}

/**
 * A thread at work: what its agent is doing now, whose agent it is, and how long this turn has run. `tint` is the
 * color of the Claude account it runs on, so its mark says which account the work spends.
 */
function WorkingRow({ thread, tint }: { thread: ThreadSummary; tint: string | undefined }) {
  const run = useRun(thread.liveRunId ?? undefined);
  const turn = run ? workTurns(run.blocks).at(-1)?.blocks : undefined;
  const startedAt = turn ? workTiming(turn, true).startedAt : undefined;
  return (
    <ThreadRow thread={thread} run={run} line={threadHeadline(thread, run)?.text ?? "Working"}>
      {isHarnessId(thread.agent) ? <HarnessLogo id={thread.agent} size={15} tint={tint} /> : null}
      {startedAt === undefined ? null : <Elapsed since={startedAt} />}
    </ThreadRow>
  );
}

/** The threads that wait on the person, the ones to act on first. Nothing when none do. */
export function WaitingSection({ threads }: { threads: ThreadSummary[] }) {
  if (threads.length === 0) return null;
  return (
    <section>
      <SectionHead>Waiting on you</SectionHead>
      {threads.map((thread) => (
        <WaitingRow key={thread.id} thread={thread} />
      ))}
    </section>
  );
}

/** The threads at work now. Nothing when none are. */
export function WorkingSection({ threads }: { threads: ThreadSummary[] }) {
  const accounts = useRpc("claude.accounts.list", {}, { enabled: threads.some((thread) => thread.agent === "claude") }).data?.accounts;
  const tint = (thread: ThreadSummary) => (thread.agent === "claude" ? accounts?.find((account) => account.id === (thread.claudeAccountId ?? DEFAULT_CLAUDE_ACCOUNT))?.color : undefined);
  if (threads.length === 0) return null;
  return (
    <section>
      <SectionHead>Working</SectionHead>
      {threads.map((thread) => (
        <WorkingRow key={thread.id} thread={thread} tint={tint(thread)} />
      ))}
    </section>
  );
}
