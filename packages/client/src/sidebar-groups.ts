import { projectThreadPrefs, type ProjectSettings, type ProjectThreadPrefs, type ThreadSummary } from "@openorc/protocol";
import { SIDEBAR_LIST } from "./sidebar-days.js";
import { orderRoots, rootStatuses } from "./sidebar-list.js";
import { sidebarFoldKey } from "./sidebar-thread-groups.js";
import type { ThreadStatus } from "./thread-row.js";

const GROUPED_FOLDS: ReadonlySet<string> = new Set([sidebarFoldKey.pinned(SIDEBAR_LIST), sidebarFoldKey.snoozed(SIDEBAR_LIST), sidebarFoldKey.resolved(SIDEBAR_LIST)]);

/**
 * Whether a saved fold names a part of the list grouped by project: a sub thread tree, a parent's subagents, a
 * project's group or its Resolved, Pinned, Snoozed, or the whole of Workspaces.
 */
export function liveGroupedFold(key: string): boolean {
  return /^(thread-(open|closed)|subagents-open|project|resolved-open):/.test(key) || GROUPED_FOLDS.has(key);
}

/**
 * A project as its group heads the list: its id, its name, and its folder for the icon its menu chooses. `cloud`: a
 * project of OpenOrc Cloud's that no project on this Mac stands for, which has no folder and no actions here. `prefs`:
 * how the project lists its threads, from its settings; missing, as for a cloud project, means the defaults.
 */
export type GroupProject = { id: string; name: string; rootPath?: string; cloud?: true; prefs?: Partial<ProjectThreadPrefs> };

/**
 * Each project's thread preferences by its id, from the projects as the host lists them. One not listed, such as a
 * project only OpenOrc Cloud has or one not read yet, gets the defaults, so it lists its threads as before they existed.
 */
export function threadPrefsLookup(
  projects: readonly { id: string; settings?: Partial<Pick<ProjectSettings, "autoResolve" | "threadOrder" | "keepResolved">> | null }[] | undefined,
): (projectId: string) => ProjectThreadPrefs {
  const byId = new Map((projects ?? []).map((project) => [project.id, projectThreadPrefs(project.settings)]));
  return (projectId) => byId.get(projectId) ?? projectThreadPrefs();
}

/** The projects only OpenOrc Cloud has, named by the rows that live in them, by name, so their order never follows work. */
export function cloudProjects(rows: readonly ThreadSummary[]): GroupProject[] {
  const named = new Map<string, string>();
  for (const row of rows) if (row.owner?.project && !named.has(row.projectId)) named.set(row.projectId, row.owner.project.name);
  return [...named].map(([id, name]) => ({ id, name, cloud: true as const })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** One project's part of the list: its threads' roots in the list's order, and how many of them wait on the person. */
export type ProjectGroup = { project: GroupProject; roots: ThreadSummary[]; waiting: number };

/**
 * A question or a failure: what only the person can move, and all a count in the sidebar counts. An unread result is
 * marked on its row and counted nowhere; work under way waits on no one.
 */
export function waitsOnYou(status: ThreadStatus | null): boolean {
  return status?.kind === "waiting" || status?.kind === "failed";
}

/**
 * How many of these roots wait on the person, each counted once with its sub threads: a question anywhere in its tree,
 * or its own failure. A sub thread's failure stays on that sub thread's row and is counted nowhere.
 */
export function waitingRoots(roots: readonly ThreadSummary[], all: readonly ThreadSummary[]): number {
  const statuses = rootStatuses(roots, all);
  return roots.filter((root) => waitsOnYou(statuses.get(root.id) ?? null)).length;
}

/**
 * The roots in their projects' groups, in the order the projects come, each keeping the list's order inside it, or,
 * for a project that lists its threads by when they started, the newest first by that. Every project has its group,
 * an empty one too; a root of a project not named here is left out.
 */
export function projectGroups(projects: readonly GroupProject[], roots: readonly ThreadSummary[], all: readonly ThreadSummary[]): ProjectGroup[] {
  const byProject = new Map<string, ThreadSummary[]>(projects.map((project) => [project.id, []]));
  for (const root of roots) byProject.get(root.projectId)?.push(root);
  return projects.map((project) => {
    const listed = byProject.get(project.id) ?? [];
    const own = project.prefs?.threadOrder === "created" ? orderRoots(listed, all, "created") : listed;
    return { project, roots: own, waiting: waitingRoots(own, all) };
  });
}

/** The rows of the workspaces the person shows. A hidden workspace's threads leave the list, not the app. */
export function inShownWorkspaces<T extends Pick<ThreadSummary, "projectId">>(rows: readonly T[], hidden: readonly string[]): T[] {
  return hidden.length ? rows.filter((row) => !hidden.includes(row.projectId)) : [...rows];
}

/** The hidden workspaces after the person ticks or unticks one in the filter. */
export function toggleWorkspace(hidden: readonly string[], id: string): string[] {
  return hidden.includes(id) ? hidden.filter((each) => each !== id) : [...hidden, id];
}

/** The hidden workspaces that still exist; one removed since is forgotten. */
export function liveHiddenWorkspaces(hidden: readonly string[], known: readonly string[]): string[] {
  return hidden.filter((id) => known.includes(id));
}

/** The filter button's name: the pinned filter when it is on, and how many workspaces it hides. */
export function threadFilterLabel({ pinnedOnly, hidden, subagentsHidden = false }: { pinnedOnly: boolean; hidden: number; subagentsHidden?: boolean }): string {
  const parts = [pinnedOnly ? "Pinned threads" : null, hidden ? `${hidden} ${hidden === 1 ? "workspace" : "workspaces"} hidden` : null, subagentsHidden ? "subagents hidden" : null].filter(Boolean);
  return parts.length ? `Filter threads: ${parts.join(", ")}` : "Filter threads";
}
