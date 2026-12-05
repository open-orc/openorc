import { expect, it } from "vitest";
import { resolvedBefore, startOfLocalDay } from "./thread-age.js";

it("starts Resolved at local midnight before yesterday, whatever the hour today", () => {
  const evening = new Date(2026, 10, 6, 20, 0).getTime();
  const justAfterMidnight = new Date(2026, 10, 6, 0, 5).getTime();
  expect(resolvedBefore(evening)).toBe(new Date(2026, 10, 5, 0, 0).getTime());
  expect(resolvedBefore(justAfterMidnight)).toBe(new Date(2026, 10, 5, 0, 0).getTime());
  expect(startOfLocalDay(evening)).toBe(new Date(2026, 10, 6, 0, 0).getTime());
  // Across a month's end the calendar, not 24-hour steps, decides.
  expect(resolvedBefore(new Date(2026, 11, 1, 9, 0).getTime())).toBe(new Date(2026, 10, 30, 0, 0).getTime());
});
