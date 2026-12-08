import type { Db } from "@openorc/db";
import { log, onRemote } from "@openorc/git";
import type { WorkSuggestionRpcResults } from "@openorc/protocol";
import type { MemoryService } from "../services/memory.js";
import type { PullRequestService } from "../services/pull-requests.js";
import type { RunService } from "../services/runs.js";
import type { TextGenerationService } from "../services/text-generation.js";
import { collectSignals, type SignalSources } from "../services/work-suggestion-signals.js";
import { WorkSuggestionService } from "../services/work-suggestions.js";
import type { Logger } from "../transport.js";
import type { Handlers } from "./types.js";

interface Dependencies {
  db: Db;
  memory: Pick<MemoryService, "recentSummaries" | "list">;
  runs: Pick<RunService, "threadActivity">;
  pullRequests: Pick<PullRequestService, "list" | "openIssues">;
  textGeneration: Pick<TextGenerationService, "complete" | "off">;
  invalidate: (keys: string[]) => void;
  log: Logger;
}

/** A folder's latest commits, each with whether a branch on origin has it: only those have a page on GitHub. */
const latestCommits: SignalSources["commits"] = async (folder, limit) =>
  Promise.all((await log(folder, null, limit)).map(async ({ sha, subject }) => ({ sha, subject, pushed: await onRemote(folder, sha) })));

/** The suggestions as the app keeps them, reading a project's standing from its own records, its checkout and GitHub. */
export function createWorkSuggestions({ db, memory, runs, pullRequests, textGeneration, invalidate, log: logger }: Dependencies): WorkSuggestionService {
  const sources: SignalSources = { db, memory, runs, pullRequests, now: Date.now, commits: latestCommits };
  return new WorkSuggestionService({
    db,
    signals: (project, account) => collectSignals(sources, project, account),
    complete: (request) => textGeneration.complete(request),
    off: () => textGeneration.off(),
    invalidate,
    log: logger,
  });
}

export function createWorkSuggestionHandlers({ suggestions }: { suggestions: WorkSuggestionService }): Pick<Handlers, keyof WorkSuggestionRpcResults> {
  return {
    "suggestions.list": ({ projectId }) => suggestions.list(projectId),
    "suggestions.refresh": ({ projectId }) => {
      // Answers at once. The look goes on behind the reply, and has the list read again when it keeps something new.
      void suggestions.refresh(projectId);
      return null;
    },
    "suggestions.dismiss": ({ id }) => {
      suggestions.dismiss(id);
      return null;
    },
  };
}
