import { z } from "zod";

/** What opening a piece of evidence shows: a thread, a task, a pull request's page, or a page on the web. */
export type WorkEvidenceOpens = { what: "thread"; threadId: string } | { what: "task"; taskId: string } | { what: "pull"; number: number } | { what: "page"; url: string };

/** One thing a suggestion stands on, as the app read it. */
export interface WorkEvidence {
  kind: "session" | "thread" | "lesson" | "decision" | "task" | "pull" | "issue" | "commit";
  /** Its own short name where it has one: "PR #63", "#47", a commit's short id. Null where its kind says enough. */
  label: string | null;
  /** What it is: a thread's or task's title, a lesson's, an issue's, a commit's subject. */
  title: string;
  /**
   * What it says for the suggestion: how a session ended, how a thread stands, a lesson's own words, a task's status.
   * Empty when there is nothing to add.
   */
  detail: string;
  /** What it opens. Null for a note, or for something that is no longer there to open: it is read where it is cited. */
  opens: WorkEvidenceOpens | null;
}

/** A piece of work worth starting in a project, with the evidence it stands on. */
export interface WorkSuggestion {
  id: string;
  projectId: string;
  /** What to do, as a short imperative: "Fix the send retry on phone". */
  title: string;
  /** Why now, in one plain sentence. */
  reason: string;
  /** The case for it in two to four sentences: what the evidence shows, and what leaving it undone costs. */
  why: string;
  /** What it stands on, in the order cited: at least one thing, at most six. */
  evidence: WorkEvidence[];
  /** A brief an agent can start from: two to four sentences naming the evidence. */
  prompt: string;
  generatedAt: number;
}

const projects = z.object({ projectId: z.string().optional() }).strict();

export const workSuggestionRpcParams = {
  /**
   * What was last worked out as worth starting, read from what is kept and never from a model: one project's, or with
   * none named every project's, project by project, the most recently looked at first.
   */
  "suggestions.list": projects,
  /**
   * Asks for a fresh look at one project, or with none named at the few worked in lately. Answers at once: the look runs
   * behind it, only when enough has changed, and the list is read again when it has something new.
   */
  "suggestions.refresh": projects,
  /** Takes one suggestion off the list. Its project is not offered that work again. */
  "suggestions.dismiss": z.object({ id: z.string() }).strict(),
};

export interface WorkSuggestionRpcResults {
  "suggestions.list": WorkSuggestion[];
  "suggestions.refresh": null;
  "suggestions.dismiss": null;
}
