import type { AllowanceWindow } from "@openorc/protocol";
import { expect, it } from "vitest";
import { usageRows, type UsageRowAccount } from "./usage-rows";

const page = { cells: 3, every: true };
const account: UsageRowAccount = { id: "claude", provider: "claude", plan: null, context: "", status: "available", windows: [], credits: [] };

function limit(id: string, label: string, usedPercent: number | null): AllowanceWindow {
  return { id, label, usedPercent, remainingPercent: null, resetsAt: null, observedAt: 1_800_000_000_000, exhausted: false };
}

it("puts Opus week in the third cell, carries Fable week onto the next row, and skips Sonnet's unknown share", () => {
  const session = limit("five_hour", "5-hour window", 10);
  const week = limit("seven_day", "7-day window", 30);
  const opus = limit("seven_day_opus", "7-day window · Opus", 50);
  const sonnet = limit("seven_day_sonnet", "7-day window · Sonnet", null);
  const fable = limit("seven_day_fable", "7-day window · Fable", 70);
  const rows = usageRows([{ ...account, windows: [session, week, opus, sonnet, fable] }], page);
  expect(rows.map(({ headed, more, cells }) => ({ headed, more, cells }))).toEqual([
    { headed: true, more: false, cells: [{ limit: session }, { limit: week }, { limit: opus, caption: "Opus week" }] },
    { headed: false, more: true, cells: [{ limit: fable, caption: "Fable week" }] },
  ]);
});

it("keeps an fx budget with an unknown share", () => {
  const budget = limit("budget", "Monthly budget", null);
  const rows = usageRows([{ ...account, id: "fx", provider: "fx", windows: [budget] }], page);
  expect(rows.map((row) => row.cells)).toEqual([[{ limit: budget, caption: "Monthly budget" }]]);
});

it("removes the repeated Codex provider and plan from the spend limit caption", () => {
  const spend = limit("codex:spend", "codex · pro · individual spend limit", 32);
  const rows = usageRows([{ ...account, id: "codex", provider: "codex", plan: "Pro", windows: [spend] }], page);
  expect(rows[0]?.cells[2]).toEqual({ limit: spend, caption: "individual spend limit" });
});
