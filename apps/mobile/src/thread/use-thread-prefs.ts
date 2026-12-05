import { threadPrefsLookup } from "@openorc/client";
import { THREAD_PREFS, WORKSPACE_ID, type ProjectThreadPrefs } from "@openorc/protocol";
import { useMemo } from "react";
import { useRpc } from "../client";
import { useShares } from "../connection/use-shares";

/**
 * How each of the Mac's projects lists its threads, by the project's id on the Mac, as its settings there say; the
 * Workspace's from its own read, since the Mac's list of projects leaves it out. Any other id (a project only OpenOrc
 * Cloud has, or any before the Mac answers) gets the defaults, and so does every project of an older Mac, which lists
 * them so whatever its settings hold. Until the Mac says which it is, as on a launch while it is asleep, the settings
 * it last gave hold. The phone only reads them: they change on the Mac.
 */
export function useThreadPrefs(): (projectId: string) => ProjectThreadPrefs {
  const projects = useRpc("projects.list", {}).data;
  const workspace = useRpc("projects.get", { id: WORKSPACE_ID }).data;
  const older = useShares(THREAD_PREFS) === false;
  return useMemo(() => threadPrefsLookup(older ? [] : [...(projects ?? []), ...(workspace ? [workspace] : [])]), [older, projects, workspace]);
}
