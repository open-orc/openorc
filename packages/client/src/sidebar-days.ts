import { resolvedBefore, startOfLocalDay, type ProjectThreadOrder, type ProjectThreadPrefs, type ThreadSummary } from "@openorc/protocol";
import { GROUP_STEP, quietRoot, rootOrder } from "./sidebar-list.js";
import { needsYouBeyond, threadNeedsYou, type NeedsYouFamilies } from "./sidebar-needs-you.js";
import { sidebarFoldKey, sidebarSectionOpen, type ThreadPage } from "./sidebar-thread-groups.js";
import { threadTreeActivity, threadTreeMatches } from "./thread-tree.js";

/** When a thread last saw work, as the sidebar groups it: the last few hours, then by calendar day. Recent and Today start open. */
export type SidebarDay = "recent" | "today" | "yesterday";

/** Where a thread's latest work files it: one of the days, or Resolved once that work is from before yesterday. */
export type SidebarPlace = SidebarDay | "resolved";

/** How far back Recent reaches. Work in the last hours stays together on top, whatever day it fell on. */
export const RECENT_MS = 3 * 60 * 60 * 1000;

export const SIDEBAR_DAYS: readonly { day: SidebarDay; label: string }[] = [
  { day: "recent", label: "Recent" },
  { day: "today", label: "Today" },
  { day: "yesterday", label: "Yesterday" },
];

const OPEN_AT_FIRST: ReadonlySet<SidebarDay> = new Set(["recent", "today"]);

/** The place for a time: the last three hours, then by local calendar day: today, yesterday, and before that resolved. */
export function sidebarPlace(at: number, now: number): SidebarPlace {
  return at >= now - RECENT_MS ? "recent" : calendarPlace(at, now);
}

/** The place for a time by local calendar day alone: today, yesterday, and before that resolved. */
function calendarPlace(at: number, now: number): Exclude<SidebarPlace, "recent"> {
  if (at >= startOfLocalDay(now)) return "today";
  if (at >= resolvedBefore(now)) return "yesterday";
  return "resolved";
}

/** When Resolved starts: the protocol's rule, which the Mac's core keeps quiet threads resolved by too. */
export { resolvedBefore };

/** Where a root and its family go: by the latest work anywhere in it. */
function rootPlace(root: ThreadSummary, all: readonly ThreadSummary[], now: number): SidebarPlace {
  return sidebarPlace(threadTreeActivity(root, all), now);
}

/**
 * Whether a thread is in Resolved: put there, or quiet since before yesterday and neither pinned nor snoozed, which keep
 * their own parts, nor waiting on the person, which its project's count shows however old its work is. A started thread
 * goes with its parent unless put there itself. `prefs` are its project's: one that turned `autoResolve` off resolves
 * only what the person put there. Missing, as for a cloud project, quiet threads resolve by their age.
 */
export function threadResolved(
  thread: Pick<ThreadSummary, "archivedAt" | "parentThreadId" | "pinnedAt" | "snoozedUntil" | "lastActivityAt" | "treeActivityAt"> & Partial<Pick<ThreadSummary, "activity">>,
  now: number,
  prefs: Partial<Pick<ProjectThreadPrefs, "autoResolve">> = {},
): boolean {
  if (thread.archivedAt) return true;
  if (prefs.autoResolve === false) return false;
  if (thread.parentThreadId || thread.pinnedAt || (thread.snoozedUntil && thread.snoozedUntil > now) || thread.activity === "waiting") return false;
  return sidebarPlace(thread.treeActivityAt ?? thread.lastActivityAt, now) === "resolved";
}

/**
 * The `quietBefore` a project's count of resolved threads asks by: the start of yesterday, or, for a project that
 * resolves nothing by its age, 0, so the host counts only the threads put there.
 */
export function quietBeforeFor(prefs: Partial<Pick<ProjectThreadPrefs, "autoResolve">> | null | undefined, now: number): number {
  return prefs?.autoResolve === false ? 0 : resolvedBefore(now);
}

/** A tree waiting on the person for an answer or an approval never goes to Resolved by its age. */
const waitsAnywhere = (root: ThreadSummary, all: readonly ThreadSummary[]) => threadTreeMatches(root, all, (row) => row.activity === "waiting");

/** The saved key of a day's fold. Days that start open save their folding; days that start folded save their opening. */
export function sidebarDayKey(day: SidebarDay): string {
  return OPEN_AT_FIRST.has(day) ? `day-closed:${day}` : `day-open:${day}`;
}

export function sidebarDayOpen(collapsed: readonly string[], day: SidebarDay): boolean {
  return collapsed.includes(sidebarDayKey(day)) !== OPEN_AT_FIRST.has(day);
}

/** The one list's name in the saved keys of its Pinned, Snoozed and Resolved folds. */
export const SIDEBAR_LIST = "threads";

const LIST_FOLDS: ReadonlySet<string> = new Set([
  ...SIDEBAR_DAYS.map(({ day }) => sidebarDayKey(day)),
  sidebarFoldKey.pinned(SIDEBAR_LIST),
  sidebarFoldKey.snoozed(SIDEBAR_LIST),
  sidebarFoldKey.resolved(SIDEBAR_LIST),
]);

/**
 * Whether a saved fold still names a part of the list: a sub thread tree, a day, or the list's Pinned, Snoozed or
 * Resolved. A day's fold that went back to its start, since the day now starts that way, says nothing more.
 */
export function liveSidebarFold(key: string): boolean {
  return /^thread-(open|closed):/.test(key) || LIST_FOLDS.has(key);
}

export type SidebarDaySection = { day: SidebarDay; label: string; roots: ThreadSummary[] };

/** Roots in their day groups, keeping their order. A tree counts as active when any thread in it last worked; resolved ones are left out. */
export function sidebarDaySections(roots: readonly ThreadSummary[], all: readonly ThreadSummary[], now: number): SidebarDaySection[] {
  const byPlace = new Map<SidebarPlace, ThreadSummary[]>();
  for (const root of roots) {
    const place = rootPlace(root, all, now);
    byPlace.set(place, [...(byPlace.get(place) ?? []), root]);
  }
  return SIDEBAR_DAYS.filter(({ day }) => byPlace.has(day)).map(({ day, label }) => ({ day, label, roots: byPlace.get(day) ?? [] }));
}

/**
 * A heading inside a project's group: today and yesterday, the previous 7 days and the previous 30 before them, then
 * each calendar month further back, by its year and month ("2026-10"). A tree is kept past yesterday because it waits
 * on the person, or because its project does not resolve quiet threads.
 */
export type ProjectDay = "today" | "yesterday" | "previous-7" | "previous-30" | `${number}-${number}`;

/** A heading's rows and the label over them. Today's rows lead the group with none: a row with no heading over it is today's. */
export type ProjectDaySection = { day: ProjectDay; label: string | null; roots: ThreadSummary[] };

/** The headings counted in days back from today, each with the start of the first local day it holds. */
const RECENT_DAYS: readonly { day: ProjectDay; label: string | null; daysBack: number }[] = [
  { day: "today", label: null, daysBack: 0 },
  { day: "yesterday", label: "Yesterday", daysBack: 1 },
  { day: "previous-7", label: "Previous 7 days", daysBack: 7 },
  { day: "previous-30", label: "Previous 30 days", daysBack: 30 },
];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * How many headings down from today's a time files: one of the recent days, else its calendar month after them. The
 * previous 30 days always reach back into the month before this one, so a month's heading never names this one. A
 * time the thread does not carry files nowhere, so its row stays under the heading of the row above it.
 */
function projectDayRank(at: number, now: number): number {
  if (!Number.isFinite(at)) return 0;
  const recent = RECENT_DAYS.findIndex(({ daysBack }) => at >= startOfLocalDay(now, daysBack));
  if (recent >= 0) return recent;
  const [then, today] = [new Date(at), new Date(now)];
  return RECENT_DAYS.length - 1 + (today.getFullYear() - then.getFullYear()) * 12 + today.getMonth() - then.getMonth();
}

/** The heading a rank names: a recent day's, or a calendar month's, with its year when that is not this one. */
function projectDay(rank: number, now: number): { day: ProjectDay; label: string | null } {
  const recent = RECENT_DAYS[rank];
  if (recent) return { day: recent.day, label: recent.label };
  const month = new Date(now);
  month.setDate(1);
  month.setMonth(month.getMonth() - (rank - RECENT_DAYS.length + 1));
  const [year, name] = [month.getFullYear(), MONTHS[month.getMonth()]!];
  return { day: `${year}-${month.getMonth() + 1}`, label: year === new Date(now).getFullYear() ? name : `${name} ${year}` };
}

/**
 * A project's rows under the headings of when their trees last worked, in the rows' own order, and only the headings
 * that hold rows. A row never files under a heading before the row above it, so a held list keeps every row where it
 * was: one that got work since stays under its old heading until the list settles and it rises. `order` is the
 * project's: listed by when they started, rows file by that day instead, so the headings still fall in the rows' order.
 */
export function projectDaySections(rows: readonly ThreadSummary[], all: readonly ThreadSummary[], now: number, order: ProjectThreadOrder = "activity"): ProjectDaySection[] {
  const sections: ProjectDaySection[] = [];
  let reached = 0;
  for (const root of rows) {
    reached = Math.max(reached, projectDayRank(order === "created" ? root.createdAt : threadTreeActivity(root, all), now));
    const day = projectDay(reached, now);
    const last = sections.at(-1);
    if (last?.day === day.day) last.roots.push(root);
    else sections.push({ ...day, roots: [root] });
  }
  return sections;
}

/** How many threads the list reads by itself to complete an open day; past it the reader asks. */
const GROWTH_LIMIT = 400;

/**
 * Whether the list reads its next page by itself: while the place the loaded threads end in is an open day, so an open
 * day is never cut short, or while Resolved is open with none of the list's quiet threads loaded yet. Inside Resolved
 * the reader asks for more.
 */
export function sidebarListGrows({ end, hasMore, collapsed, limit = 0 }: { end: SidebarPlace | null; hasMore: boolean; collapsed: readonly string[]; limit?: number }): boolean {
  if (!hasMore || limit >= GROWTH_LIMIT || end === "resolved") return false;
  return !end || sidebarDayOpen(collapsed, end) || sidebarSectionOpen(collapsed, "resolved", SIDEBAR_LIST);
}

/**
 * Whether the list grouped by project reads its next page by itself: until the loaded threads reach Resolved, so every
 * group is whole. Inside Resolved the reader asks for more.
 */
export function sidebarGroupsGrow({ end, hasMore, limit }: { end: SidebarPlace | null; hasMore: boolean; limit: number }): boolean {
  return hasMore && limit < GROWTH_LIMIT && end !== "resolved";
}

/**
 * Whether a project read apart (a `ProjectPage`) reads its next page by itself: while it has more and its group holds
 * less than one press of "Show N more" past the rows it shows, so that press always has rows to open.
 */
export function projectPageGrows({ hasMore, hidden, limit }: { hasMore: boolean; hidden: number; limit: number }): boolean {
  return hasMore && hidden < GROUP_STEP && limit < GROWTH_LIMIT;
}

/** How many threads that need you the list reads past its pages. Older hosts ignore that filter and answer with their newest threads. */
export const NEEDS_YOU_PAGE = 50;

const unique = (rows: readonly ThreadSummary[]) => [...new Map(rows.map((thread) => [thread.id, thread])).values()];

/**
 * Resolved's roots, newest work first: the ones put there, from their own read, and the list's own threads quiet since
 * before yesterday. Each read is whole only down to its last loaded root, so the merge stops at the newer of those
 * edges while either read has more; the open thread's tree always stays.
 */
function resolvedRoots(
  { quiet, put, pagesHaveMore, lastPaged }: { quiet: ThreadSummary[]; put: ThreadPage | undefined; pagesHaveMore: boolean; lastPaged: ThreadSummary | undefined },
  all: readonly ThreadSummary[],
  holdsActive: (root: ThreadSummary) => boolean,
) {
  const activity = (root: ThreadSummary | undefined) => (root ? threadTreeActivity(root, all) : -Infinity);
  const edge = Math.max(pagesHaveMore ? activity(lastPaged) : -Infinity, put?.hasMore ? activity(put.rest.at(-1)) : -Infinity);
  const roots = unique([...quiet, ...(put?.rest ?? [])])
    .filter((root) => activity(root) >= edge || holdsActive(root))
    .sort((a, b) => activity(b) - activity(a) || b.id.localeCompare(a.id));
  return { roots, hasMore: pagesHaveMore || Boolean(put?.hasMore) };
}

/**
 * What Resolved's page is made of: its read while it is open; folded, none of it but the open thread, when that one was
 * put there, so the list never hides where you are.
 */
export function resolvedRows(open: boolean, read: ThreadSummary[] | undefined, selected: ThreadSummary | null | undefined): ThreadSummary[] | undefined {
  if (open && read) return read;
  return selected?.archivedAt ? [] : undefined;
}

/**
 * One project's own read of its active threads, in the project's own order, for a project whose quiet threads stay in
 * its rows. The list's pages stop where Resolved starts, so such a project's older threads come from here. `projectIds`
 * are the ids the read asked by.
 */
export type ProjectPage = { projectIds: readonly string[]; order: ProjectThreadOrder; page: ThreadPage };

/**
 * Whether a project's read holds a root whole: it has no more, or the root comes no later in the project's order than
 * the last root it read. By latest work the list's pages hold every project whole down to their own last root too, so
 * the two together reach the older of the two; by when threads started only the project's read does. A root the open
 * thread's tree holds is left out of where the read ends, since the read keeps that one whatever its place.
 */
function projectReadHolds(
  { order, page }: ProjectPage,
  all: readonly ThreadSummary[],
  { pagesHaveMore, lastPaged, holdsActive }: { pagesHaveMore: boolean; lastPaged: ThreadSummary | undefined; holdsActive: (root: ThreadSummary) => boolean },
): (root: ThreadSummary) => boolean {
  if (!page.hasMore || (order === "activity" && !pagesHaveMore)) return () => true;
  const compare = rootOrder(order, all);
  const ends = [...page.pinned, ...page.rest, ...page.snoozed].filter((root) => !holdsActive(root));
  if (order === "activity" && lastPaged) ends.push(lastPaged);
  const end = ends.sort(compare).at(-1);
  if (!end) return () => false;
  return (root) => compare(root, end) <= 0;
}

/**
 * The roots of the projects read apart as far as each one's reads hold it whole, so a press on "Show N more" never
 * skips a root not read yet; every other root as it is. A root that is not quiet (`quietRoot`), or that holds the open
 * thread, always stays, as its row always shows.
 */
function wholeInProjectPages(
  roots: readonly ThreadSummary[],
  projectPages: readonly ProjectPage[],
  all: readonly ThreadSummary[],
  edge: { pagesHaveMore: boolean; lastPaged: ThreadSummary | undefined; holdsActive: (root: ThreadSummary) => boolean },
): ThreadSummary[] {
  if (!projectPages.length) return [...roots];
  const reads = projectPages.map((read) => ({ ids: new Set(read.projectIds), holds: projectReadHolds(read, all, edge) }));
  const quiet = quietRoot(all);
  const stays = (root: ThreadSummary) => edge.holdsActive(root) || !quiet(root);
  return roots.filter((root) => stays(root) || reads.every(({ ids, holds }) => !ids.has(root.projectId) || holds(root)));
}

/**
 * The list's parts from the pages it read: pins first (under the pinned filter, every pin), then the rest in their
 * days, snoozed threads apart, and Resolved at the foot. `pins` is the read of every pin, so an old pin still leads,
 * `needsYou` the read of threads that need you, so one past the loaded pages still shows in its folded day, and
 * `resolved` the read of threads put in Resolved. A sub thread that needs you goes under its parent wherever any of these
 * reads holds that parent; `families` are the reads that bring the parents none of them holds (`familiesToRead`).
 * `shown` keeps a folded part's rows down to the open thread's tree, so the list never hides where you are;
 * `shownInDay` keeps a folded day's trees that need you too. `end` is the place the loaded pages reach, which decides
 * whether the list reads on.
 *
 * `autoResolves` says whether a project's quiet threads go to Resolved by their age; one that says no keeps them in its
 * rows, and its Resolved holds only what was put there. `projectPages` are such projects' own reads, whose roots join
 * the rest without moving `end`, `hasMore` or where Resolved is whole, so they never stop the list reading on.
 */
export function sidebarDayList({
  pages,
  pins,
  needsYou,
  families,
  resolved,
  pinnedOnly,
  activeId,
  now,
  autoResolves = () => true,
  projectPages = [],
}: {
  pages: readonly ThreadPage[];
  pins?: ThreadPage;
  needsYou?: ThreadPage;
  families?: NeedsYouFamilies;
  resolved?: ThreadPage;
  pinnedOnly: boolean;
  activeId: string | null | undefined;
  now: number;
  autoResolves?: (projectId: string) => boolean;
  projectPages?: readonly ProjectPage[];
}) {
  const hasMore = pages.some((page) => page.hasMore);
  const put = pinnedOnly ? undefined : resolved;
  const apart = pinnedOnly ? [] : projectPages;
  const loaded = unique([...(pins?.list ?? []), ...pages.flatMap((page) => page.list), ...apart.flatMap(({ page }) => page.list)]);
  const beyond = needsYouBeyond({ needsYou: pinnedOnly ? undefined : needsYou, families, loaded, resolved: put?.list ?? [], now });
  // A parent that gained sub threads from another read counts fewer held back behind its page, roots as every row.
  const { held } = beyond;
  const all = unique([...loaded, ...beyond.rows, ...(put?.list ?? [])]).map(held);
  const latestFirst = rootOrder("activity", all);
  const pinned = unique([...(pins?.pinned ?? []), ...pages.flatMap((page) => page.pinned)])
    .map(held)
    .sort(latestFirst);
  const unpinned = (thread: ThreadSummary) => !pinned.some((pin) => pin.id === thread.id);
  const holdsActive = (root: ThreadSummary) => Boolean(activeId) && threadTreeMatches(root, all, (row) => row.id === activeId);
  const paged = pinnedOnly ? [] : pages.flatMap((page) => page.rest.filter(unpinned).map(held)).sort(latestFirst);
  const last = paged.at(-1);
  const apartRoots = apart.flatMap(({ page }) => page.rest.filter(unpinned).map(held));
  const listed = unique([...paged, ...beyond.roots.map(held), ...apartRoots]);
  const unfiled = wholeInProjectPages(listed, apart, all, { pagesHaveMore: hasMore, lastPaged: last, holdsActive }).sort(latestFirst);
  const quiet = unfiled.filter((root) => autoResolves(root.projectId) && rootPlace(root, all, now) === "resolved" && !waitsAnywhere(root, all));
  const rest = unfiled.filter((root) => !quiet.includes(root));
  const snoozed = pinnedOnly ? [] : pages.flatMap((page) => page.snoozed.map(held)).sort(latestFirst);
  return {
    all,
    hasMore,
    pinned,
    rest,
    snoozed,
    resolved: pinnedOnly ? { roots: [], hasMore: false } : resolvedRoots({ quiet, put, pagesHaveMore: hasMore, lastPaged: last }, all, holdsActive),
    end: last ? rootPlace(last, all, now) : null,
    sections: sidebarDaySections(rest, all, now),
    shown: (roots: readonly ThreadSummary[], open: boolean) => (open ? [...roots] : roots.filter(holdsActive)),
    shownInDay: (roots: readonly ThreadSummary[], open: boolean) => (open ? [...roots] : roots.filter((root) => holdsActive(root) || threadTreeMatches(root, all, threadNeedsYou))),
  };
}

export type SidebarDayList = ReturnType<typeof sidebarDayList>;
