import type { GitHubPulls, PullsAt } from "@openorc/git";
import type { ProjectOpenPulls } from "@openorc/protocol";
import type { SystemService } from "./system.js";

/** How long one answer from GitHub serves every screen that asks. */
const KEPT_MS = 30_000;

/** A project and where gh reads its pull requests. */
export interface OpenPullsOf {
  projectId: string;
  at: PullsAt;
}

/**
 * Projects' open pull requests at a glance, every project's read from GitHub in one request and kept a short while. A
 * screen asks ahead of opening, again once open, and for one project as for all of them: each is answered from the
 * read already made or under way. With no gh there are none to tell. A read GitHub did not answer fails with why, and
 * is not kept: the next ask reads again.
 */
export class OpenPulls {
  private readonly kept = new Map<string, { read: Promise<ProjectOpenPulls[]>; until: number }>();

  constructor(
    private readonly github: Pick<GitHubPulls, "openPulls">,
    private readonly system: Pick<SystemService, "info">,
  ) {}

  /** The read kept under `key`, or a new one of `projects` when none is kept or it has aged out. */
  read(key: string, projects: () => OpenPullsOf[]): Promise<ProjectOpenPulls[]> {
    const known = this.kept.get(key);
    if (known && known.until > Date.now()) return known.read;
    const read = this.ask(projects());
    const kept = { read, until: Date.now() + KEPT_MS };
    this.kept.set(key, kept);
    read.catch(() => {
      if (this.kept.get(key) === kept) this.kept.delete(key);
    });
    return read;
  }

  private async ask(projects: OpenPullsOf[]): Promise<ProjectOpenPulls[]> {
    if (projects.length === 0 || !(await this.system.info()).gh.installed) return [];
    const read = await this.github.openPulls(projects.map((project) => project.at));
    return projects.flatMap(({ projectId }, index) => {
      const open = read[index];
      return open ? [{ projectId, ...open }] : [];
    });
  }
}
