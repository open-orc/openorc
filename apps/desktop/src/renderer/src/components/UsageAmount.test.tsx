import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AmountCell } from "./UsageAmount";

afterEach(cleanup);

it.each([true, false])("keeps the name and reset date of an fx monthly budget with an unknown share (roomy=%s)", (roomy) => {
  const now = new Date(2026, 11, 10).getTime();
  const resetsAt = new Date(2027, 0, 1).getTime();
  const budget = { id: "gateway:budget", label: "Monthly budget", usedPercent: null, remainingPercent: null, resetsAt, observedAt: now, exhausted: false };
  render(
    <table>
      <tbody>
        <tr>
          <AmountCell amount={{ limit: budget, caption: budget.label }} now={now} reading="local" roomy={roomy} />
        </tr>
      </tbody>
    </table>,
  );
  const cell = screen.getByRole("cell");
  expect(within(cell).getByText("Not reported")).toBeTruthy();
  expect(within(cell).getByText("Monthly budget")).toBeTruthy();
  const date = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(resetsAt);
  expect(within(cell).getByText(date)).toBeTruthy();
  expect(cell.querySelector(".amount-share")).toBeNull();
});
