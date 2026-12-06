import { run } from "./exec.js";

/** Runs the user's own gh in a repository and returns what it printed. A failure rejects with a GhError. */
export type GhRunner = (cwd: string, args: string[], input?: string) => Promise<string>;

/**
 * GitHub answered with an error, or gh exited with one. `stderr` says it in a line; `stdout` is GitHub's error body,
 * which names the actual problem, as `gh api` prints it.
 */
export class GhError extends Error {
  constructor(
    readonly stderr: string,
    readonly stdout = "",
  ) {
    super(stderr.trim() || "gh failed");
    this.name = "GhError";
  }
}

export const runGh: GhRunner = async (cwd, args, input) => {
  const result = await run("gh", cwd, args, { timeoutMs: 60_000, okCodes: [0, 1], ...(input === undefined ? {} : { input }) });
  if (result.code !== 0) throw new GhError(result.stderr, result.stdout);
  return result.stdout;
};

/** gh's api asks github.com unless told otherwise whenever more than one host is signed in, so another host is named. */
export const hostname = (host: string): string[] => (host === "github.com" ? [] : ["--hostname", host]);

/** The specific reasons in a GitHub API error body, such as "Can not approve your own pull request". */
export function githubErrorReason(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { message?: string; errors?: (string | { message?: string })[] };
    const reasons = (parsed.errors ?? []).map((item) => (typeof item === "string" ? item : item.message)).filter((reason): reason is string => Boolean(reason));
    return reasons.length > 0 ? reasons.join(" ") : (parsed.message ?? null);
  } catch {
    return null;
  }
}
