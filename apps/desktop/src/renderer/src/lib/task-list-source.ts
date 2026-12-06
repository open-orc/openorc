import type { OnlineTaskPage, Project, SpaceProject } from "@openorc/protocol";
import { useQuery } from "@tanstack/react-query";
import { onlineTaskKey, onlineTaskTags, readOnlineTaskPages } from "@openorc/client";
import { core } from "./rpc";
import { useSpaceProjects, useSpaceRpc } from "./space-queries";
import { localTaskRecord, onlineTaskRecord } from "./task-records";
import { useTaskOnlineScope, useTaskOnlineQuery, type TaskOnlineScope } from "./task-online-query";
import { composedTaskAttention } from "./task-attention";
import type { TaskShelf } from "./task-list-state";
import { readTaskContent } from "./task-access-cache";
import { taskRefreshInterval } from "./task-refresh";
import { organizationContentGate } from "./organization-content-gate";

export function useTaskProjects(scope: TaskOnlineScope | null) {
  return useQuery({
    queryKey: ["online-tasks", scope?.accountId, scope?.spaceId, "projects"],
    queryFn: () => readTaskContent(organizationContentGate, scope, () => core.call("spaces.projects", { spaceId: scope?.spaceId ?? "" })),
    meta: { tags: onlineTaskTags(scope?.spaceId ?? "") },
    enabled: Boolean(scope),
    retry: false,
  });
}

/** The cloud's reads behind the list, with no ID guessing or local persistence of online records. */
function useOnlineTaskList(projectId: string | null, assignedToMe: boolean, shelf: TaskShelf) {
  const { scope, availability, status } = useTaskOnlineScope();
  const projects = useTaskProjects(scope);
  const selected = projects.data?.find((project) => project.key === projectId);
  const input = {
    spaceId: scope?.spaceId ?? "",
    ...(selected?.hostedProjectId && { projectId: selected.hostedProjectId }),
    ...(assignedToMe && { assignee: "me" as const }),
    ...(shelf !== "active" && { status: shelf }),
  };
  const enabled = Boolean(scope && projects.data && (!projectId || selected?.hostedProjectId));
  const online = useQuery({
    queryKey: scope ? onlineTaskKey(scope, "list", { ...input, selected: projectId }) : ["online-tasks", "disabled-list"],
    queryFn: () => readTaskContent(organizationContentGate, scope, () => readOnlineTaskPages((page) => core.call("tasks.online.list", page), input)),
    meta: { tags: onlineTaskTags(input.spaceId) },
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => taskRefreshInterval(query.state.data),
  });
  return { scope, availability, availabilityLoading: status.isLoading, projects, online, enabled };
}

/** The current space's tasks on OpenOrc Cloud as the list shows them, and whether they are still being read or failed. */
function useCloudTaskRows(projectId: string | null, assignedToMe: boolean, shelf: TaskShelf) {
  const { scope, availability, availabilityLoading, projects, online, enabled } = useOnlineTaskList(projectId, assignedToMe, shelf);
  const presentations = useSpaceProjects();
  const reads = scope ? [projects, ...(enabled ? [online] : [])] : [];
  return {
    scope,
    availability,
    rows: onlineRecords(scope && enabled && !online.error ? scope : null, online.data, projects.data, presentations.data),
    error: reads.find((read) => read.error)?.error ?? null,
    loading: availabilityLoading || reads.some((read) => read.isLoading),
    refetch: () => Promise.all(reads.map((read) => read.refetch())),
  };
}

/** One list reads both authorities: this computer's tasks, and the cloud's beside them. */
export function useTaskListSource(projectId: string | null, assignedToMe: boolean, shelf: TaskShelf = "active") {
  const local = useSpaceRpc("tasks.list", projectId ? { projectId } : {});
  const cloud = useCloudTaskRows(projectId, assignedToMe, shelf);
  const localRows = assignedToMe && cloud.scope ? [] : (local.data ?? []).map(localTaskRecord);
  // This computer's tasks are a list by themselves, which the cloud's join when they arrive. Only an organization's
  // list with none of this computer's in it is the cloud's to give, so only that one waits for it.
  const waits = Boolean(cloud.scope && !cloud.scope.personal && localRows.length === 0);
  return {
    data: [...localRows, ...cloud.rows],
    scope: cloud.scope,
    availability: cloud.availability,
    error: local.error ?? (waits ? cloud.error : null),
    isLoading: local.isLoading || (waits && cloud.loading),
    /** The cloud's tasks are still being read beside the ones the list shows, so a list with none in view is not yet empty. */
    cloudLoading: !waits && cloud.loading,
    /** The cloud's tasks did not arrive beside the ones the list shows. */
    cloudError: waits ? null : cloud.error,
    refetch: async () => {
      await Promise.all([local.refetch(), cloud.refetch()]);
    },
  };
}

export function useTaskAttentionCount(): number {
  const local = useSpaceRpc("tasks.list", {});
  const { scope } = useTaskOnlineScope();
  const online = useTaskOnlineQuery(scope, "tasks.online.attention", { spaceId: scope?.spaceId ?? "" });
  return composedTaskAttention(local.data ?? [], scope && !online.error ? (online.data?.count ?? 0) : 0);
}

function onlineRecords(scope: TaskOnlineScope | null, page: OnlineTaskPage | undefined, projects: SpaceProject[] = [], presentations: Project[] = []) {
  return scope ? (page?.tasks ?? []).map((task) => onlineTaskRecord(task, scope.accountId, projects, presentations)) : [];
}
