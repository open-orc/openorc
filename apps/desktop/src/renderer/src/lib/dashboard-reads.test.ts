// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureRpc, prefetchRpc } from "./client";
import { readDashboardAhead } from "./dashboard-reads";

vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  prefetchRpc: vi.fn(() => Promise.resolve()),
  ensureRpc: vi.fn(() => Promise.resolve([{ id: "p1" }, { id: "p2" }])),
}));

const asked = () => vi.mocked(prefetchRpc).mock.calls.map(([method]) => method);

describe("readDashboardAhead", () => {
  beforeEach(() => {
    vi.mocked(prefetchRpc).mockClear();
    vi.mocked(ensureRpc).mockClear();
  });

  it("asks only this computer while the app merely started", async () => {
    readDashboardAhead(null, false);
    await Promise.resolve();
    expect(asked().sort()).toEqual(["computer.load", "suggestions.list", "threads.list"]);
    expect(ensureRpc).not.toHaveBeenCalled();
  });

  it("asks GitHub and reads the week once the person reaches for the screen", async () => {
    readDashboardAhead("p2", true);
    await vi.waitFor(() => expect(asked()).toContain("projects.activityAcross"));
    expect(asked()).toContain("pulls.open");
    const week = vi.mocked(prefetchRpc).mock.calls.find(([method]) => method === "projects.activityAcross");
    expect(week?.[1]).toMatchObject({ ids: ["p2"] });
  });
});
