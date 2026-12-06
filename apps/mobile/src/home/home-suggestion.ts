import { threadWaitsOnYou } from "@openorc/client";
import { isSubagentThread, type InboxItem, type ThreadSummary } from "@openorc/protocol";

/** The scoped lists establish visibility and ownership. The inbox only supplies a reason for a matching run. */
export function homeSuggestion(attention: readonly ThreadSummary[], recent: readonly ThreadSummary[], inbox: readonly InboxItem[], now: number) {
  const visible = (thread: ThreadSummary) => !thread.archivedAt && !thread.teamInstanceId && !isSubagentThread(thread) && !(thread.snoozedUntil && thread.snoozedUntil > now);
  const waiting = attention.filter((thread) => visible(thread) && threadWaitsOnYou(thread)).sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  const thread = waiting[0] ?? recent.find((item) => visible(item) && item.activity !== "waiting");
  if (!thread) return null;
  const ask = waiting.length ? inbox.find((item) => item.kind === "thread" && item.thread.id === thread.id && item.runId === thread.liveRunId) : null;
  const waitingLabel = ask?.reason === "approval" ? "Needs your approval" : "Needs your reply";
  const label = waiting.length ? waitingLabel : "Continue thread";
  return { thread, label, waiting: waiting.length, detail: ask?.detail };
}
