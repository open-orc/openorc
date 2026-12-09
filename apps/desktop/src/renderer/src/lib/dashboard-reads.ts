import type { RpcParams } from "@openorc/protocol";
import { useEffect } from "react";
import { ensureRpc, prefetchRpc } from "./client";
import { hourBoundaries } from "./dashboard";
import { focusedProject, useLayout } from "./layout";
import { spaceNavigation } from "./space-navigation";
import { frozenSpace, spaceParams } from "./space-queries";

/**
 * The dashboard's answers are kept an hour after the screen closes: opening it again shows every list at once, as it
 * last stood, while a fresh read runs behind it.
 */
export const DASHBOARD_KEPT = { gcTime: 60 * 60_000 } as const;
/**
 * What the computer is doing is read again every time it is asked for: a reading a moment old is not how it stands
 * now. The last one shows meanwhile.
 */
export const DASHBOARD_LIVE = { ...DASHBOARD_KEPT, staleTime: 0 } as const;
/** How long after the app starts its first reads are left alone before the dashboard's begin. */
const SETTLE_MS = 2_000;

/** The dashboard's scope as a read's params: one project, or every one. */
export const dashboardScope = (projectId: string | null): { projectId?: string } => (projectId ? { projectId } : {});

/** The threads the dashboard lists: those at work and those that wait on the person. */
export const dashboardThreads = (projectId: string | null): RpcParams<"threads.list"> => ({
  ...dashboardScope(projectId),
  filter: "active",
  orderBy: "activity",
  needsYou: true,
  excludeSubagents: true,
});

/**
 * The week strip's read of the projects it covers, as one: the same through the hour for the same projects, so a read
 * made ahead is the one the screen uses.
 */
export const dashboardWeek = (projectIds: string[], now = Date.now()): RpcParams<"projects.activityAcross"> => ({ ids: projectIds, boundaries: hourBoundaries(now) });

/**
 * Starts the dashboard's reads ahead of the screen, so it opens with its lists in place. A read still fresh is left
 * alone. What this computer answers by itself is always read. `reached` says the person is at the screen's row, about
 * to open it: only then is GitHub asked for the pull requests, a request nobody made while the app merely started,
 * and the week strip's scan of the projects' last seven days run.
 */
export function readDashboardAhead(projectId: string | null, reached: boolean): void {
  const { current, ownership } = spaceNavigation.getState();
  const scope = dashboardScope(projectId);
  // Nothing of an organization closed to the person is asked for, ahead of its screen as on it.
  if (!frozenSpace(current)) void prefetchRpc("threads.list", spaceParams("threads.list", dashboardThreads(projectId), current, ownership), DASHBOARD_KEPT);
  void prefetchRpc("computer.load", scope, DASHBOARD_LIVE);
  void prefetchRpc("suggestions.list", scope, DASHBOARD_KEPT);
  if (!reached) return;
  void prefetchRpc("pulls.open", scope, DASHBOARD_KEPT);
  // An organization's projects are read with the organization; only this computer's own list is known ahead.
  if (current) return;
  void ensureRpc("projects.list", {}).then(
    (projects) => {
      const ids = projects.map((project) => project.id).filter((id) => !projectId || id === projectId);
      if (ids.length > 0) void prefetchRpc("projects.activityAcross", dashboardWeek(ids), DASHBOARD_KEPT);
    },
    () => undefined,
  );
}

/** Starts the dashboard's own reads once the app has settled after its start, for the project in focus then. */
export function useDashboardReadAhead(): void {
  useEffect(() => {
    const settled = setTimeout(() => readDashboardAhead(focusedProject(useLayout.getState()), false), SETTLE_MS);
    return () => clearTimeout(settled);
  }, []);
}
