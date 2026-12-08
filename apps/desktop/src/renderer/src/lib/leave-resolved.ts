import { isSubagentThread, type ResolveAllResult, type Thread } from "@openorc/protocol";
import { ensureRpc } from "./client";
import { core } from "./rpc";
import { newThread, useRouter } from "./router";
import { useThreadTabs, type ThreadTab } from "./thread-tabs";

/** What deciding needs of a thread: where it sits and when it went to Resolved. */
export type FamilyThread = Pick<Thread, "id" | "parentThreadId" | "parentRelation" | "archivedAt">;

/** How many steps up a shown thread is followed to the one resolved; a thread deeper than that stays. */
const MAX_DEPTH = 8;

/**
 * Whether a thread the window shows went to Resolved with `resolved`, by the rule the core reopens a family by: the
 * thread itself, or one under it whose every step up to it was resolved in the same moment or is a subagent, which goes
 * with its parent. A pinned or snoozed thread is left out with everything under it, and one resolved on its own before
 * keeps its own moment, so both stay. `known` holds the threads read so far, null for a read that failed, which keeps
 * the thread; while one on the way up is still unread, its id comes back instead, to be read and asked again.
 */
export function goesWith(resolved: Pick<Thread, "id" | "archivedAt">, id: string, known: ReadonlyMap<string, FamilyThread | null>): boolean | string {
  if (id === resolved.id) return true;
  let at = id;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    if (!known.has(at)) return at;
    const thread = known.get(at);
    if (!thread?.parentThreadId || (thread.archivedAt !== resolved.archivedAt && !isSubagentThread(thread))) return false;
    if (thread.parentThreadId === resolved.id) return true;
    at = thread.parentThreadId;
  }
  return false;
}

/** A thread as the core has it now, or null when it cannot say, so a thread that cannot be read stays. */
async function readThread(id: string): Promise<FamilyThread | null> {
  try {
    return (await core.call("threads.get", { id })) ?? null;
  } catch {
    return null;
  }
}

/** The threads among `ids` that went with `resolved`, reading each step up for all of them at once. */
async function goingWith(resolved: Pick<Thread, "id" | "archivedAt">, ids: readonly string[]): Promise<Set<string>> {
  const known = new Map<string, FamilyThread | null>();
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    const unread = new Set(ids.map((id) => goesWith(resolved, id, known)).filter((next) => typeof next === "string"));
    if (!unread.size) break;
    await Promise.all([...unread].map(async (id) => known.set(id, await readThread(id))));
  }
  return new Set(ids.filter((id) => goesWith(resolved, id, known) === true));
}

/**
 * Whether the thread is a conversation of Orclings, an Orcling's own or a group's. Those are listed among the Orclings
 * whether resolved or not, so leaving one would only lose the person their place. One that cannot be told stays too.
 */
async function orclingChat(id: string): Promise<boolean> {
  try {
    const [orclings, groups] = await Promise.all([ensureRpc("orclings.list", {}), ensureRpc("orclings.groups.list", {})]);
    return [...orclings, ...groups].some((chat) => chat.threadId === id);
  } catch {
    return true;
  }
}

/** The threads in the window's panes, while it shows threads. */
function panes(): string[] {
  const { route, threadIds } = useRouter.getState();
  if (route.view !== "thread") return [];
  return threadIds.length ? threadIds : [route.threadId];
}

/** The tabs that hold a thread, with its id, leaving out those already folding away. */
function threadTabs(): { tab: ThreadTab; threadId: string }[] {
  const { tabs, leaving } = useThreadTabs.getState();
  return tabs.flatMap((tab) => (tab.route.view === "thread" && !leaving.includes(tab.id) ? [{ tab, threadId: tab.route.threadId }] : []));
}

/** Every thread the window shows, in a pane or a tab. */
function shownThreads(): string[] {
  return [...new Set([...panes(), ...threadTabs().map(({ threadId }) => threadId)])];
}

/** A window on nothing but leaving threads starts a new thread, as a step Back returns over; a split closes just those panes. */
function leavePanes(leaving: ReadonlySet<string>, projectId: string): void {
  const shown = panes();
  const gone = shown.filter((id) => leaving.has(id));
  if (!gone.length) return;
  if (gone.length === shown.length) return newThread(projectId);
  for (const id of gone) useRouter.getState().closeThreadPane(id);
}

/**
 * Behind another screen, such as Settings, closing the current tab would take the window off that screen. The tab
 * turns to a new thread in the project instead, as it would have on screen, or gives way to a tab that holds one.
 */
function turnCurrentTab(tab: ThreadTab, projectId: string): void {
  const { tabs, leaving } = useThreadTabs.getState();
  const fresh = tabs.find((each) => each.route.view === "newthread" && each.route.projectId === projectId && !leaving.includes(each.id));
  if (!fresh) return useThreadTabs.setState({ tabs: tabs.map((each) => (each.id === tab.id ? { ...each, route: { view: "newthread", projectId } } : each)) });
  useThreadTabs.setState({ active: fresh.id });
  useThreadTabs.getState().close(tab.id);
}

/** Closes the tabs that hold a leaving thread, the current one last so it never hands over to another that is closing. */
function closeTabs(leaving: ReadonlySet<string>, projectId: string): void {
  const { active } = useThreadTabs.getState();
  const { view } = useRouter.getState().route;
  const behind = view !== "thread" && view !== "newthread" && view !== "team-chat";
  const closing = threadTabs()
    .filter(({ threadId }) => leaving.has(threadId))
    .map(({ tab }) => tab)
    .sort((a, b) => Number(a.id === active) - Number(b.id === active));
  for (const tab of closing) {
    if (tab.id === active && behind) turnCurrentTab(tab, projectId);
    else useThreadTabs.getState().close(tab.id);
  }
}

/** Takes the panes, then the tabs, off the leaving threads. */
function leave(leaving: ReadonlySet<string>, projectId: string): void {
  if (!leaving.size) return;
  leavePanes(leaving, projectId);
  closeTabs(leaving, projectId);
}

/**
 * After the person resolves a thread in this window, the window stops showing it and the threads under it that were
 * resolved with it, so they leave the sidebar rather than stay held there as the open thread. What is shown is read
 * once the core has answered, so a window the person has taken elsewhere since stays where it is. A screen that is not
 * a thread, such as Settings, stays too, though the tabs behind it still close. A conversation of Orclings stays.
 */
export async function leaveResolved(resolved: Pick<Thread, "id" | "projectId" | "archivedAt">): Promise<void> {
  if (!resolved?.archivedAt || (await orclingChat(resolved.id))) return;
  // The thread itself needs no read, so the window leaves it as soon as the core answers, not once the slowest of the
  // other shown threads is read.
  leave(new Set([resolved.id]), resolved.projectId);
  // Only what is shown now is weighed, so a thread the person opens while the family is read, or opens again by Back,
  // stays.
  const others = shownThreads().filter((id) => id !== resolved.id);
  if (others.length) leave(await goingWith(resolved, others), resolved.projectId);
}

/**
 * After the person resolves a project's threads at once, the window stops showing any that went, as it does for one
 * Resolve: a window on nothing else goes to a new thread in `projectId`, a split closes just those panes, and their tabs
 * close. The core names every thread that went, the ones under each root too, and the helpers under them, which go
 * with their conversation though never marked resolved, so no family is read here.
 */
export function leaveAllResolved({ resolved, subagents }: Pick<ResolveAllResult, "resolved" | "subagents">, projectId: string): void {
  leave(new Set([...resolved, ...subagents]), projectId);
}
