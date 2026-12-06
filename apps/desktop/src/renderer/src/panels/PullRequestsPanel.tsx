import type { Project } from "@openorc/protocol";
import { RefreshCw } from "../components/icons";
import { PageCrumbs } from "../components/PageTitle";
import { PanelBar, PanelBarMeta } from "../components/PanelBar";
import { PullRequestActions, PullRequestPage } from "../components/PullRequestPage";
import { pullRequestsUnavailable, PullRequestRows, usePullEntries } from "../components/PullRequestRows";
import { Empty, IconButton, Tooltip } from "../components/ui";
import { cn } from "../lib/cn";
import { noPullRequestFilters, pullRequestNarrowing, stateTabs } from "../lib/pull-requests";
import { useSpaceRpc as useRpc } from "../lib/space-queries";

/** The Pull requests page's own first view of a project, so the two share what they have read. */
const everything = pullRequestNarrowing(noPullRequestFilters);
/** What GitHub counts by: the same filters, whatever their order. */
const { sort: _sort, ...counted } = everything;
const noneOpen = stateTabs.find((tab) => tab.value === "open")!.empty;

/**
 * The project's pull requests beside a thread: the open ones, those waiting on the person first. A row opens its pull
 * request here, in the list's place: `pull` names the one shown, and `onOpen` asks for one, or for the list again.
 */
export function PullRequestsPanel({ project, pull, onOpen }: { project: Project; pull: number | null; onOpen: (pull: number | null) => void }) {
  if (pull) return <OnePullRequest key={pull} projectId={project.id} number={pull} onBack={() => onOpen(null)} />;
  return <OpenPullRequests project={project} onOpen={onOpen} />;
}

/** One pull request as the Pull requests screen shows it, under the way back to the list. */
function OnePullRequest({ projectId, number, onBack }: { projectId: string; number: number; onBack: () => void }) {
  return (
    <section className="pull-panel" aria-label={`Pull request #${number}`}>
      <PanelBar
        title={
          <PageCrumbs parent="Pull requests" onParent={onBack}>
            <span className="tabular">#{number}</span>
          </PageCrumbs>
        }
      >
        <PullRequestActions projectId={projectId} number={number} />
      </PanelBar>
      <PullRequestPage projectId={projectId} number={number} />
    </section>
  );
}

function OpenPullRequests({ project, onOpen }: { project: Project; onOpen: (pull: number) => void }) {
  const system = useRpc("system.info", {});
  const reason = pullRequestsUnavailable({ ghInstalled: system.data?.gh.installed, projects: [project] });
  const { reads, refreshing, entries } = usePullEntries([project], "open", everything, !reason);
  // GitHub's own count: the rows are only the first page of them.
  const counts = useRpc("pulls.counts", { projectId: project.id, ...counted }, { enabled: !reason });
  const count = counts.data?.open;
  return (
    <div className="pull-panel">
      <PanelBar title="Pull requests" meta={count === undefined ? null : <PanelBarMeta>{count}</PanelBarMeta>}>
        <Tooltip label="Refresh">
          <IconButton aria-label="Refresh pull requests" disabled={Boolean(reason)} onClick={() => [...reads, counts].forEach((read) => void read.refetch())}>
            <RefreshCw size={15} className={cn(refreshing && "animate-spin")} />
          </IconButton>
        </Tooltip>
      </PanelBar>
      <PullRequestRows loading={!system.data} reason={reason} entries={entries} query="" tab="open" empty={<Empty title={noneOpen} />} onOpen={(_, number) => onOpen(number)} />
    </div>
  );
}
