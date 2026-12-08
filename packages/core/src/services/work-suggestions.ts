import { projects, recentlyWorkedProjects, threads, workSuggestions, type Db, type SuggestedWork } from "@openorc/db";
import { WORKSPACE_ID, type AgentKind, type Project, type Thread, type WorkSuggestion } from "@openorc/protocol";
import type { Logger } from "../transport.js";
import { threadAccount } from "./claude-account-separation.js";
import type { Completion } from "./text-generation.js";
import { MOST_SUGGESTED, SUGGESTER, evidence, readSuggestions, suggestionPrompt, suggestionSchema } from "./work-suggestion-prompt.js";
import { ACTIVE_MS, nothingRead, signatureOf, type ProjectSignals } from "./work-suggestion-signals.js";

/** A project's suggestions stand this long before its evidence is weighed again. */
const FRESH_MS = 12 * 60 * 60_000;
/**
 * A look that kept nothing new leaves its project alone this long. The dashboard asks every time it opens, so without
 * it an answer that cannot be used would be asked for again on each visit, and each ask is a model run.
 */
const REST_MS = 30 * 60_000;
/** The projects a refresh of every project looks at: those worked in most recently. */
const PROJECTS_LOOKED_AT = 3;

interface Dependencies {
  db: Db;
  /** Where a project stands, as the Claude account may see it. */
  signals: (project: Project, account: string) => Promise<ProjectSignals>;
  complete: (request: { prompt: string; schema: object; system: string; agent: AgentKind; claudeAccountId?: string }) => Promise<Completion>;
  /** Whether the person switched background text off. No project is looked at while it is. */
  off: () => boolean;
  invalidate: (keys: string[]) => void;
  log: Logger;
  now?: () => number;
}

/** Two titles name the same work when only their case or outer spaces differ. */
const worded = (title: string) => title.trim().toLowerCase();

/**
 * The work worth starting next in each project, worked out by a model from what the app already knows and kept, so
 * the list is read without one. A project is looked at again only when its suggestions have gone stale and what the
 * look reads has changed.
 */
export class WorkSuggestionService {
  private readonly looking = new Map<string, Promise<void>>();
  /** When each project's last look kept nothing new. Forgotten when the app quits, which costs one early look. */
  private readonly rested = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly deps: Dependencies) {
    this.now = deps.now ?? Date.now;
  }

  /**
   * One project's suggestions, or with none named every project's, project by project, the most recently looked at
   * first. Which of them a screen shows is the screen's to say.
   */
  list(projectId?: string): WorkSuggestion[] {
    const { db } = this.deps;
    const sets = projectId ? [workSuggestions.get(db, projectId)] : workSuggestions.listed(db);
    return sets.flatMap((set) => set?.items.slice(0, MOST_SUGGESTED) ?? []);
  }

  /**
   * Looks again at one project, or with none named at the few worked in most recently. The promise ends when every look
   * has, and never rejects: a look that fails is logged and leaves what is kept as it was.
   */
  refresh(projectId?: string): Promise<void> {
    const ids = projectId ? [projectId] : recentlyWorkedProjects(this.deps.db, this.now() - ACTIVE_MS).slice(0, PROJECTS_LOOKED_AT);
    return Promise.all(ids.map((id) => this.look(id))).then(() => undefined);
  }

  /** Takes a suggestion off the list for good. Its title is kept as turned down, so its project is not offered it again. */
  dismiss(id: string): void {
    workSuggestions.dismiss(this.deps.db, id);
    this.deps.invalidate(["suggestions"]);
  }

  /** One look at a project at a time: asking again while one runs joins it. */
  private look(projectId: string): Promise<void> {
    const running = this.looking.get(projectId);
    if (running) return running;
    const look = this.lookAt(projectId)
      .catch((error: unknown) => this.deps.log.warn(`Suggestions for project ${projectId} were not worked out: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => this.looking.delete(projectId));
    this.looking.set(projectId, look);
    return look;
  }

  private async lookAt(projectId: string): Promise<void> {
    const { db } = this.deps;
    // Workspace is no project, and a project this Mac has no folder for is not in its list.
    const project = projectId === WORKSPACE_ID ? null : projects.get(db, projectId);
    const kept = workSuggestions.get(db, projectId);
    // With background text off no model would be asked, so GitHub and git are not read for a question nobody answers.
    if (!project || this.deps.off() || !this.due(projectId, kept?.generatedAt)) return;
    // The project's most recently active conversation lends its agent and account, as it would to name itself.
    const [speaker] = threads.list(db, { projectId, filter: "all", orderBy: "activity", excludeSubagents: true, limit: 1 });
    if (!speaker) return;
    const signals = await this.deps.signals(project, threadAccount(speaker));
    const signature = signatureOf(signals);
    if (kept?.signature === signature) this.rest(projectId);
    else if (nothingRead(signals)) this.keep(projectId, signature, []);
    else await this.think({ project, speaker, signals, signature, turnedDown: workSuggestions.turnedDown(db, projectId) });
  }

  /** Whether a project is looked at now: its suggestions are missing or stale, and its last look did not just come up empty. */
  private due(projectId: string, generatedAt: number | undefined): boolean {
    const now = this.now();
    if (generatedAt !== undefined && now - generatedAt < FRESH_MS) return false;
    const rested = this.rested.get(projectId);
    return rested === undefined || now - rested >= REST_MS;
  }

  private async think(look: { project: Project; speaker: Thread; signals: ProjectSignals; signature: string; turnedDown: string[] }): Promise<void> {
    const { project, speaker } = look;
    const completion = await this.deps.complete({
      system: SUGGESTER,
      schema: suggestionSchema,
      prompt: suggestionPrompt({ project: project.name, today: new Date(this.now()).toISOString().slice(0, 10), evidence: evidence(look.signals), turnedDown: look.turnedDown }),
      agent: speaker.agent,
      ...(speaker.claudeAccountId ? { claudeAccountId: speaker.claudeAccountId } : {}),
    });
    // An agent that cannot be asked says nothing about the project, so the next ask tries again at once.
    if (completion.kind === "unavailable") return;
    const suggested = completion.kind === "answered" ? readSuggestions(completion.text, look.signals) : null;
    if (suggested) this.keep(project.id, look.signature, suggested);
    else this.rest(project.id);
  }

  private rest(projectId: string): void {
    this.rested.set(projectId, this.now());
  }

  /** Keeps a project's new set in place of its old one, and has the list read again. */
  private keep(projectId: string, signature: string, suggested: SuggestedWork[]): void {
    const { db } = this.deps;
    // Read now, not before the model was asked: what the person turned down while it thought stays out as well.
    const taken = new Set(workSuggestions.turnedDown(db, projectId).map(worded));
    const items = suggested.filter(({ title }) => {
      if (taken.has(worded(title))) return false;
      taken.add(worded(title));
      return true;
    });
    workSuggestions.replace(db, { projectId, generatedAt: this.now(), signature, items });
    this.deps.invalidate(["suggestions"]);
  }
}
