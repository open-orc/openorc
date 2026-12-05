import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { threadPrefsLookup } from "@openorc/client";
import { projectThreadPrefs, WORKSPACE_ID, type Project, type ProjectThreadPrefs } from "@openorc/protocol";
import { ensureRpc, useRpc, useRpcMutation } from "./client";
import { useSpaceProjects } from "./space-queries";

/**
 * Each project's choices of how the sidebar lists its threads, by its id: the projects on this Mac, and the Workspace's,
 * which the list of projects leaves out. A project only OpenOrc Cloud has, or one not read yet, gets the defaults.
 */
export function useThreadPrefsLookup(): (projectId: string) => ProjectThreadPrefs {
  const projects = useSpaceProjects(true);
  const workspace = useRpc("projects.get", { id: WORKSPACE_ID });
  return threadPrefsLookup([...(projects.data ?? []), ...(workspace.data ? [workspace.data] : [])]);
}

/**
 * One project's choices, the defaults where the core keeps none for it. Until its own read answers they come from the
 * list of projects, as the sidebar has them; `undefined` while neither knows them yet.
 */
export function useProjectThreadPrefs(projectId: string): ProjectThreadPrefs | undefined {
  const own = useRpc("projects.get", { id: projectId });
  const listed = useRpc("projects.list", {}).data?.find((project) => project.id === projectId);
  if (!own.isPending) return projectThreadPrefs(own.data?.settings);
  return listed && projectThreadPrefs(listed.settings);
}

/** The same outside React, as a shortcut needs it: from the cache when there, else from the core. */
export function readProjectThreadPrefs(projectId: string): Promise<ProjectThreadPrefs> {
  return ensureRpc("projects.get", { id: projectId }).then(
    (project) => projectThreadPrefs(project?.settings),
    () => projectThreadPrefs(),
  );
}

/**
 * Saves a project's thread choices at once, showing each before the host answers; a refused one goes back, and `error`
 * keeps the host's words. The saved project goes straight into the reads that hold it, so the list takes the change
 * without waiting for them to load again. The host's answer lands only while its caller is mounted, so a menu keeps
 * this in what outlives it.
 */
export function useThreadPrefsSave(projectId: string, saved: Partial<ProjectThreadPrefs> | null | undefined) {
  const queryClient = useQueryClient();
  const update = useRpcMutation("projects.updateSettings");
  const [draft, setDraft] = useState<Partial<ProjectThreadPrefs> | null>(null);
  const save = (patch: Partial<ProjectThreadPrefs>) => {
    setDraft(patch);
    update.mutate(
      { id: projectId, settings: patch },
      {
        onSuccess: (project) => {
          queryClient.setQueryData(["projects.get", { id: projectId }], project);
          queryClient.setQueryData<Project[]>(["projects.list", {}], (list) => list?.map((each) => (each.id === project.id ? project : each)));
          setDraft(null);
        },
        onError: () => setDraft(null),
      },
    );
  };
  return { prefs: projectThreadPrefs({ ...saved, ...draft }), save, pending: update.isPending, error: update.error };
}

export type ThreadPrefsSave = ReturnType<typeof useThreadPrefsSave>;
