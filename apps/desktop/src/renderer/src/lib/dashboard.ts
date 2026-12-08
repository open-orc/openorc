import { approvalDetail, readQuestions, type Block } from "@openorc/client";
import type { ProjectActivity, OpenPull, WorkEvidence } from "@openorc/protocol";
import { activityLevels, formatCount } from "./project-activity";

type ApprovalBlock = Extract<Block, { kind: "approval" }>;

export const HOUR = 3_600_000;
/** The columns of the week strip: the last seven days, an hour each. */
export const WEEK_HOURS = 7 * 24;

/** Hour starts from seven days back through the end of this hour, so the read stays one read for the hour. */
export function hourBoundaries(now: number): number[] {
  const end = Math.floor(now / HOUR) * HOUR + HOUR;
  return Array.from({ length: WEEK_HOURS + 1 }, (_, index) => end - (WEEK_HOURS - index) * HOUR);
}

/**
 * A week read by the hour: how many of `rows` dots each hour lights, by its rank among the hours with work in them,
 * and the week's turns and steps. A week not read yet is a quiet one.
 */
export function weekActivity(activity: ProjectActivity | undefined, rows: number): { levels: number[]; turns: number; steps: number } {
  const hours = Array.from({ length: WEEK_HOURS }, (_, index) => ({ turns: activity?.days[index]?.turns ?? 0, steps: activity?.days[index]?.steps ?? 0 }));
  const total = (key: "turns" | "steps") => hours.reduce((sum, hour) => sum + hour[key], 0);
  return {
    levels: activityLevels(
      hours.map((hour) => hour.turns + hour.steps),
      rows,
    ),
    turns: total("turns"),
    steps: total("steps"),
  };
}

/** What the sentence counts. */
export interface BriefCounts {
  working: number;
  waiting: number;
  /** Pull requests that could merge now. */
  ready: number;
  /** Pull requests GitHub asks the person to review. */
  review: number;
}

/** One clause of the sentence: the words that count, then the rest of it. */
export interface BriefClause {
  strong: string;
  rest: string;
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const amount = (count: number) => WORDS[count] ?? formatCount(count);
const be = (count: number) => (count === 1 ? "is" : "are");
const threads = (count: number) => `${amount(count)} ${count === 1 ? "thread" : "threads"}`;
const pulls = (count: number) => `${amount(count)} pull ${count === 1 ? "request" : "requests"}`;

/**
 * The state of everything as the clauses of one sentence, in the order a person acts on them. A clause that follows
 * one about the same thing drops the noun, as in "three threads are working, two are waiting on you". None when
 * nothing is going on.
 */
export function briefClauses({ working, waiting, ready, review }: BriefCounts): BriefClause[] {
  const clauses: BriefClause[] = [];
  if (working) clauses.push({ strong: threads(working), rest: `${be(working)} working` });
  if (waiting) clauses.push({ strong: working ? amount(waiting) : threads(waiting), rest: `${be(waiting)} waiting on you` });
  if (ready) clauses.push({ strong: pulls(ready), rest: `${be(ready)} ready to merge` });
  if (review) clauses.push({ strong: ready ? amount(review) : pulls(review), rest: `${review === 1 ? "wants" : "want"} your review` });
  return clauses;
}

/** What joins a clause to the ones before it: nothing, a comma, or the "and" before the last. */
export function clauseJoin(index: number, count: number): string {
  if (index === 0) return "";
  if (index < count - 1) return ", ";
  return count === 2 ? " and " : ", and ";
}

/** The longest command a row shows whole, and the longest reason an agent gives for one. */
const WHOLE_COMMAND = 160;
const WHOLE_REASON = 240;

/** Whether a row shows all of `words`: one line of them, no longer than `most`. */
const shownWhole = (words: string, most: number) => words.length <= most && !words.includes("\n");

/**
 * The command a waiting approval asks to run, when a row can show all of what it allows: one line, short enough to
 * read before it is allowed, under the agent's reason for it when it gives one. Null for a longer or many-line command
 * or reason and for a request that is no command, which are answered in the thread, where the whole request shows.
 */
export function wholeCommand(block: ApprovalBlock): string | null {
  const detail = approvalDetail(block);
  if (typeof detail !== "string" || !shownWhole(block.reason?.trim() ?? "", WHOLE_REASON)) return null;
  const command = detail.trim();
  return command !== "" && shownWhole(command, WHOLE_COMMAND) ? command : null;
}

/** What a waiting ask asks, in one line that may be cut: the question itself, or the command or tool it wants. */
export function askLine(block: ApprovalBlock): string {
  if (block.approvalKind === "user_input") return readQuestions(block.input)[0]?.question || "Has a question for you";
  const detail = approvalDetail(block);
  if (typeof detail === "string") return `Wants to run ${detail.replace(/\s+/g, " ").trim()}`;
  return `Wants to use ${block.toolName ?? block.approvalKind}`;
}

/** How long something has run, to the unit that matters: "38s", "12m", "1h 4m". */
export function elapsedWords(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** How many of a meter's ten dots a share lights: at least one from a whole percent up, none under it. */
export function meterDots(percent: number): number {
  return percent >= 1 ? Math.min(10, Math.max(1, Math.round(percent / 10))) : 0;
}

/**
 * Servers in the order their list shows them: the most dots first, then by port. A share is ordered as it is drawn, so
 * idle servers, whose share moves under a percent from one read to the next, keep their rows and a Stop stays under
 * the pointer that reached for it.
 */
export function serversByLoad<T extends { cpuPercent: number; port: number }>(servers: T[]): T[] {
  return [...servers].sort((left, right) => meterDots(right.cpuPercent) - meterDots(left.cpuPercent) || left.port - right.port);
}

/** The most suggestions the dashboard lists. */
const SUGGESTIONS_SHOWN = 4;

/**
 * Projects' suggestions as the dashboard lists them: the first of every project before the second of any, a few in
 * all, so one busy project does not crowd the others out. The projects keep the order they came in.
 */
export function suggestionsInTurn<T extends { projectId: string }>(suggestions: T[]): T[] {
  const projects = new Map<string, T[]>();
  for (const suggestion of suggestions) projects.set(suggestion.projectId, [...(projects.get(suggestion.projectId) ?? []), suggestion]);
  const lists = [...projects.values()];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, round) => lists.flatMap((list) => list.slice(round, round + 1)))
    .flat()
    .slice(0, SUGGESTIONS_SHOWN);
}

/**
 * New thread's words once a suggestion's brief is written there: after the person's own words, in place of another
 * suggestion's brief waiting alone, and as they were when they hold the brief already.
 */
export function withBrief(waiting: string, brief: string, others: string[]): string {
  if (waiting.includes(brief)) return waiting;
  const own = waiting.trim();
  return own && !others.includes(own) ? `${own}\n\n${brief}` : brief;
}

/** One entry a repository: two projects on the same one tell the same pull requests, listed once, under the first. */
export function oncePerRepository<T extends { repository: string }>(read: T[]): T[] {
  const seen = new Set<string>();
  return read.filter(({ repository }) => !seen.has(repository) && Boolean(seen.add(repository)));
}

export type CheckDot = "ok" | "bad" | "run";

/** Where a pull request's checks leave it: a dot for each check that ran, and the word and tone they come to. */
export interface PullStanding {
  dots: CheckDot[];
  /** Null when the checks say nothing the pull request's own state does not. */
  word: string | null;
  tone: "ok" | "bad" | null;
  ready: boolean;
}

const DOT_ORDER: CheckDot[] = ["ok", "bad", "run"];
/** A check that neither passed nor still runs counts against the pull request; a skipped one is left out before this. */
const DOT_OF: Record<OpenPull["checks"][number], CheckDot> = { passed: "ok", running: "run", failed: "bad", cancelled: "bad", skipped: "bad" };

/**
 * A pull request's standing from its checks and GitHub's word on merging. It is ready when it is no draft, every check
 * that ran has passed, GitHub can merge it, and no review stands in its way. Skipped checks count for nothing.
 */
export function pullStanding(pull: Pick<OpenPull, "isDraft" | "reviewDecision" | "checks" | "mergeable">): PullStanding {
  const dots = pull.checks
    .filter((state) => state !== "skipped")
    .map((state) => DOT_OF[state])
    .sort((left, right) => DOT_ORDER.indexOf(left) - DOT_ORDER.indexOf(right));
  const count = (dot: CheckDot) => dots.filter((each) => each === dot).length;
  const standing = (word: string | null, tone: PullStanding["tone"] = null, ready = false): PullStanding => ({ dots, word, tone, ready });
  if (count("bad")) return standing(`${count("bad")} failing`, "bad");
  if (count("run")) return standing(`${count("ok")} of ${dots.length} checks`);
  if (pull.mergeable === false) return standing("Conflicts", "bad");
  const reviewed = pull.reviewDecision !== "changes_requested" && pull.reviewDecision !== "review_required";
  if (!pull.isDraft && dots.length > 0 && pull.mergeable === true && reviewed) return standing("Ready to merge", "ok", true);
  return standing(null);
}

/** Whether the next move on a pull request is the person's: GitHub asks their review, or theirs has changes requested. */
export function pullWantsYou(pull: Pick<OpenPull, "askedOfYou" | "yours" | "reviewDecision">): boolean {
  return pull.askedOfYou || (pull.yours && pull.reviewDecision === "changes_requested");
}

/** Where a pull request stands with its reviews, when its checks have nothing to say. */
export function pullReviewWord(pull: Pick<OpenPull, "askedOfYou" | "isDraft" | "reviewDecision">): string {
  if (pull.askedOfYou || pull.reviewDecision === "review_required") return "Review required";
  if (pull.reviewDecision === "changes_requested") return "Changes requested";
  if (pull.isDraft) return "Draft";
  return pull.reviewDecision === "approved" ? "Approved" : "Open";
}

/** Memory at the precision a glance needs: "620 MB", "2.1 GB". */
export function memoryWords(bytes: number): string {
  const megabytes = bytes / 1_048_576;
  return megabytes < 1024 ? `${Math.round(megabytes)} MB` : `${(megabytes / 1024).toFixed(1)} GB`;
}

/** What a suggestion stands on of one kind, as a label a glance can read. */
export interface ProofPill {
  label: string;
  items: WorkEvidence[];
}

const PROOF_NOUNS: Record<WorkEvidence["kind"], readonly [one: string, many: string]> = {
  session: ["session", "sessions"],
  thread: ["thread", "threads"],
  lesson: ["lesson", "lessons"],
  decision: ["decision", "decisions"],
  task: ["task", "tasks"],
  pull: ["pull request", "pull requests"],
  issue: ["issue", "issues"],
  commit: ["commit", "commits"],
};

/**
 * A suggestion's evidence as pills, a pill a kind in the order first cited. A lone pull request or issue goes by its
 * own name, as "PR #63" or "#47"; anything else by how many there are.
 */
export function proofPills(evidence: WorkEvidence[]): ProofPill[] {
  const kinds = new Map<WorkEvidence["kind"], WorkEvidence[]>();
  for (const item of evidence) kinds.set(item.kind, [...(kinds.get(item.kind) ?? []), item]);
  return [...kinds].map(([kind, items]) => {
    const [one, many] = PROOF_NOUNS[kind];
    const named = items.length === 1 && (kind === "pull" || kind === "issue") ? items[0]?.label : null;
    return { label: named ?? `${items.length} ${items.length === 1 ? one : many}`, items };
  });
}
