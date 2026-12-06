import { useEffect, useState } from "react";
import type { PullRequestCounts, PullRequestStateFilter } from "@openorc/protocol";
import { RefreshCw } from "../components/icons";
import { PullRequestPalette, PullRequestSortMenu, PullRequestTokens } from "../components/PullRequestPalette";
import { pullRequestsUnavailable, PullRequestRows, usePullEntries } from "../components/PullRequestRows";
import { PullRequestEditActions, PullRequestViewMenu, SaveViewDialog } from "../components/PullRequestViewMenu";
import { ScopedTitle } from "../components/ScopedTitle";
import { TopBar } from "../components/TopBar";
import { Button, Empty, IconButton, Tooltip } from "../components/ui";
import { cn } from "../lib/cn";
import { focusedProject, useLayout } from "../lib/layout";
import { openPullRequest } from "../lib/router";
import {
  activeView,
  builtInViews,
  hasPullRequestFilters,
  listOf,
  noPullRequestFilters,
  onGitHub,
  pullRequestNarrowing,
  readDefaultViewId,
  readPullRequestViews,
  rememberListState,
  startingListState,
  stateTabs,
  watchPullRequestViews,
  writeDefaultViewId,
  writePullRequestFilters,
  writePullRequestViews,
  type PullRequestListState,
  type PullRequestView,
} from "../lib/pull-requests";
import { useRpcs } from "../lib/client";
import { useSpaceProjects, useSpaceRpc as useRpc } from "../lib/space-queries";
import "./pages.css";
import "./pull-requests.css";

/** The state tabs, each a word and how many pull requests it holds under the filters set. */
function StateTabs({ value, counts, onChange }: { value: PullRequestStateFilter; counts: PullRequestCounts | null; onChange: (state: PullRequestStateFilter) => void }) {
  return (
    <div role="group" aria-label="State" className="pull-state-tabs">
      {stateTabs.map((tab) => (
        <button key={tab.value} type="button" aria-pressed={value === tab.value} className="pull-state-tab" onClick={() => onChange(tab.value)}>
          {tab.label}
          {counts ? <span className="pull-state-count">{counts[tab.value]}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Every repository's counts added up, once they've all come in. */
function totalCounts(reads: { data?: PullRequestCounts | undefined }[]): PullRequestCounts | null {
  if (reads.length === 0 || reads.some((read) => !read.data)) return null;
  const total: PullRequestCounts = { open: 0, draft: 0, merged: 0, closed: 0, any: 0 };
  for (const read of reads) for (const tab of stateTabs) total[tab.value] += read.data![tab.value];
  return total;
}

/** An empty list after a search or filters, with the way back to everything, or an empty state tab. An order filters nothing out. */
function NothingFound({ list, onClear }: { list: PullRequestListState; onClear: () => void }) {
  if (hasPullRequestFilters({ ...list.filters, sort: "newest" }) || list.query.trim() !== "")
    return (
      <Empty title="No matching pull requests" action={<Button onClick={onClear}>Clear filters</Button>}>
        {list.query.trim() ? "Try a different search, or other filters." : "Nothing here matches these filters."}
      </Empty>
    );
  const title = stateTabs.find((tab) => tab.value === list.state)!.empty;
  return <Empty title={title} />;
}

/**
 * The list's state and the views it can show as: the built-in ones and yours, the one showing, and the default. A
 * change edits the view showing, which may be one the list's filters came to match rather than the one it opened as.
 */
function useListViews() {
  const [list, setList] = useState<PullRequestListState>(startingListState);
  const [saved, setSaved] = useState<PullRequestView[]>(readPullRequestViews);
  const [defaultId, setDefaultId] = useState(readDefaultViewId);
  useEffect(() => rememberListState(list), [list]);
  // Another window on this page saves, deletes and defaults views too.
  useEffect(
    () =>
      watchPullRequestViews(() => {
        setSaved(readPullRequestViews());
        setDefaultId(readDefaultViewId());
      }),
    [],
  );

  const views = [...builtInViews, ...saved];
  const active = activeView(views, list);
  const shown = active ?? views.find((view) => view.id === list.base) ?? builtInViews[0]!;

  const change = (patch: Partial<PullRequestListState>) => {
    setList({ ...list, base: shown.id, ...patch });
    if (patch.filters) writePullRequestFilters(patch.filters);
  };
  // A change applies to the views as stored, so it keeps what another window saved since this one last read them.
  const changeViews = (change: (stored: PullRequestView[]) => PullRequestView[]) => {
    const next = change(readPullRequestViews());
    setSaved(next);
    writePullRequestViews(next);
  };
  const changeDefault = (id: string | null) => {
    setDefaultId(id);
    writeDefaultViewId(id);
    // With no default the page opens with the filters last set, the view's own, and so would open as it after all.
    if (!id) writePullRequestFilters(noPullRequestFilters);
  };
  // What a view keeps of the list: everything but the view it started as.
  const current = { state: list.state, filters: list.filters, query: list.query };
  const saveNew = (name: string, makeDefault: boolean) => {
    const existing = readPullRequestViews().find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    const view: PullRequestView = { id: existing?.id ?? crypto.randomUUID(), name, ...current };
    changeViews((stored) => (existing ? stored.map((entry) => (entry.id === existing.id ? view : entry)) : [...stored, view]));
    if (makeDefault) changeDefault(view.id);
    change({ base: view.id });
  };
  const saveOver = () => changeViews((stored) => stored.map((view) => (view.id === shown.id ? { ...view, ...current } : view)));
  const remove = (view: PullRequestView) => {
    changeViews((stored) => stored.filter((entry) => entry.id !== view.id));
    if (view.id === defaultId) changeDefault(null);
    change(listOf(builtInViews[0]!));
  };
  return { list, views, shown, edited: !active, defaultId, change, changeDefault, saveNew, saveOver, remove };
}

/**
 * Pull requests on GitHub for the selected project, or for every project on GitHub, as a view: the title names it and
 * switches it, the tabs pick a state, and the palette narrows it by anything GitHub's filters can. Each row says where
 * it stands with the person and ends in their next move when it is theirs: a review GitHub asks of them, a draft review
 * waiting on this Mac, or the thread of their own pull request that has changes requested. Everything is read through
 * the user's own gh.
 */
export function PullRequestList() {
  const projectId = useLayout(focusedProject);
  const system = useRpc("system.info", {});
  // A project only the cloud has is read on GitHub by its name, as one with a folder here is read in it.
  const projectList = useSpaceProjects();
  const { list, views, shown, edited, defaultId, change, changeDefault, saveNew, saveOver, remove } = useListViews();
  const [saving, setSaving] = useState(false);
  const narrowing = pullRequestNarrowing(list.filters);
  const { sort: _sort, ...counted } = narrowing;

  const scoped = (projectList.data ?? []).filter((project) => (projectId ? project.id === projectId : onGitHub(project.gitRemote)));
  const reason = pullRequestsUnavailable({ ghInstalled: system.data?.gh.installed, projects: projectList.data ? scoped : [] });
  const offered = reason ? [] : scoped;
  const { reads, refreshing, entries } = usePullEntries(scoped, list.state, narrowing, !reason);
  const countReads = useRpcs(
    "pulls.counts",
    scoped.map((project) => ({ projectId: project.id, ...counted })),
    { enabled: !reason },
  );
  // A search looks only through the pull requests loaded, which GitHub's counts know nothing of, so the tabs count
  // nothing while there is one rather than disagree with the list.
  const counts = list.query.trim() ? null : totalCounts(countReads);
  const loaded = entries.flatMap((entry) => (entry.rows ?? []).map(({ pull }) => pull));
  const labelColors = new Map(loaded.flatMap((pull) => pull.labels).map((label) => [label.name.toLowerCase(), label.color] as const));
  const target = { filters: list.filters, query: list.query };

  return (
    <>
      <TopBar
        actions={
          <span className="flex items-center gap-1">
            {edited ? <PullRequestEditActions shown={shown} onRevert={() => change(listOf(shown))} onSave={saveOver} onSaveNew={() => setSaving(true)} /> : null}
            <Tooltip label="Refresh">
              <IconButton aria-label="Refresh pull requests" disabled={Boolean(reason)} onClick={() => [...reads, ...countReads].forEach((read) => void read.refetch())}>
                <RefreshCw size={15} className={cn(refreshing && "animate-spin")} />
              </IconButton>
            </Tooltip>
          </span>
        }
      >
        <ScopedTitle>
          <PullRequestViewMenu
            views={views}
            shown={shown}
            edited={edited}
            defaultId={defaultId}
            onApply={(view) => change(listOf(view))}
            onSaveNew={() => setSaving(true)}
            onDefault={changeDefault}
            onDelete={remove}
          />
        </ScopedTitle>
      </TopBar>
      <div className="page-column list-page list-page-wide">
        <div className="pull-toolbar">
          <StateTabs value={list.state} counts={counts} onChange={(state) => change({ state })} />
          <div className="pull-toolbar-end">
            <PullRequestPalette projects={offered} target={target} onChange={change} pulls={loaded} enabled={!reason} />
            <PullRequestSortMenu value={list.filters.sort} onChange={(sort) => change({ filters: { ...list.filters, sort } })} />
          </div>
        </div>
        <PullRequestTokens target={target} onChange={change} labelColors={labelColors} projects={offered} />
        <PullRequestRows
          loading={!projectList.data || !system.data}
          reason={reason}
          entries={entries}
          query={list.query}
          tab={list.state}
          empty={<NothingFound list={list} onClear={() => change({ filters: noPullRequestFilters, query: "" })} />}
          onOpen={openPullRequest}
        />
      </div>
      {saving ? (
        <SaveViewDialog
          state={list}
          onSave={(name, makeDefault) => {
            saveNew(name, makeDefault);
            setSaving(false);
          }}
          onClose={() => setSaving(false)}
        />
      ) : null}
    </>
  );
}
