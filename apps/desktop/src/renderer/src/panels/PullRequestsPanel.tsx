import type { Project } from "@openorc/protocol";
import { RefreshCw } from "../components/icons";
import { PanelBar, PanelBarMeta } from "../components/PanelBar";
import { pullRequestsUnavailable, PullRequestRows, usePullEntries } from "../components/PullRequestRows";
import { Empty, IconButton, Tooltip } from "../components/ui";
import { cn } from "../lib/cn";
import { noPullRequestFilters, pullRequestNarrowing, stateTabs } from "../lib/pull-requests";
import { useSpaceRpc as useRpc } from "../lib/space-queries";

/** The Pull requests page's own first view of a project, so the two share what they have read. */
const everything = pullRequestNarrowing(noPullRequestFilters);
const noneOpen = stateTabs.find((tab) => tab.value === "open")!.empty;

/** The project's open pull requests beside a thread, the ones waiting on the person first. A row opens its page. */
export function PullRequestsPanel({ project }: { project: Project }) {
  const system = useRpc("system.info", {});
  const reason = pullRequestsUnavailable({ ghInstalled: system.data?.gh.installed, projects: [project] });
  const { reads, refreshing, entries } = usePullEntries([project], "open", everything, !reason);
  const count = entries[0]?.rows?.length;
  return (
    <div className="pull-panel">
      <PanelBar title="Pull requests" meta={count === undefined ? null : <PanelBarMeta>{count}</PanelBarMeta>}>
        <Tooltip label="Refresh">
          <IconButton aria-label="Refresh pull requests" disabled={Boolean(reason)} onClick={() => reads.forEach((read) => void read.refetch())}>
            <RefreshCw size={15} className={cn(refreshing && "animate-spin")} />
          </IconButton>
        </Tooltip>
      </PanelBar>
      <PullRequestRows loading={!system.data} reason={reason} entries={entries} query="" tab="open" empty={<Empty title={noneOpen} />} />
    </div>
  );
}
