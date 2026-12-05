/** Local midnight `daysAgo` days before `now`'s own day, in the time zone of the machine that asks. */
export function startOfLocalDay(now: number, daysAgo = 0): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date.getTime();
}

/**
 * When Resolved starts: work before the start of yesterday, local time, is resolved by its age. The sidebar files
 * threads by it and the Mac's core keeps a quiet thread resolved by it, so the two never disagree about a thread.
 */
export function resolvedBefore(now: number): number {
  return startOfLocalDay(now, 1);
}
