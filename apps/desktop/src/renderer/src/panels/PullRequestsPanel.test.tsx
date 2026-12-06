import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Project, PullRequestSummary } from "@openorc/protocol";
import { queryClient } from "../lib/client";
import { core } from "../lib/rpc";
import { PullRequestsPanel } from "./PullRequestsPanel";

vi.mock("../lib/rpc", () => ({ core: { call: vi.fn(), onReady: vi.fn(), onPush: () => () => {} } }));
/** The page itself is covered where the Pull requests screen shows it; here it only has to be the one asked for. */
vi.mock("../components/PullRequestPage", () => ({
  PullRequestPage: ({ projectId, number }: { projectId: string; number: number }) => <div data-testid="page">{`${projectId}#${number}`}</div>,
  PullRequestActions: () => null,
}));

const project = { id: "studio", name: "studio", gitRemote: "git@github.com:acme/studio.git" } as Project;
const pull = (number: number, title: string) =>
  ({
    number,
    title,
    url: `https://github.com/acme/studio/pull/${number}`,
    state: "open",
    isDraft: false,
    reviewDecision: null,
    author: "mara",
    headRefName: `branch-${number}`,
    baseRefName: "main",
    additions: 3,
    deletions: 1,
    updatedAt: 1,
    labels: [],
    comments: 0,
  }) as unknown as PullRequestSummary;

let open: PullRequestSummary[];
let asked: PullRequestSummary[];

beforeEach(() => {
  queryClient.setDefaultOptions({ queries: { retry: false } });
  open = [pull(1, "Create the welcome flow"), pull(2, "Polish the picker")];
  asked = [];
  vi.mocked(core.call).mockImplementation(async (method, params) => {
    const p = params as { state: string; review?: string; authors?: string[] };
    if (method === "system.info") return { gh: { installed: true, loggedIn: true } } as never;
    if (method === "pulls.list") {
      if (p.review === "awaiting_you_or_team") return asked as never;
      return (p.authors?.includes("@me") ? [] : open) as never;
    }
    if (method === "pulls.review.get") return null as never;
    if (method === "pulls.counts") return { open: 62, draft: 0, merged: 0, closed: 0, any: 62 } as never;
    if (method === "threads.list" || method === "orclings.list") return [] as never;
    throw new Error(`Unexpected RPC: ${method}`);
  });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.resetAllMocks();
});

const onOpen = vi.fn();
const show = (shown: number | null = null) =>
  render(
    <QueryClientProvider client={queryClient}>
      <PullRequestsPanel project={project} pull={shown} onOpen={onOpen} />
    </QueryClientProvider>,
  );

it("lists the project's open pull requests, the one waiting on the person first with its move", async () => {
  asked = [open[1]!];
  show();
  const list = await screen.findByRole("region", { name: "studio pull requests" });
  const review = await within(list).findByRole("button", { name: "Review" });
  const rows = within(list).getAllByRole("button", { name: /, #\d+, / });
  expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([expect.stringContaining("Polish the picker"), expect.stringContaining("Create the welcome flow")]);
  expect(rows[0]!.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The count is GitHub's own, of every open pull request, and the rows are the first page of them.
  expect(await screen.findByText("62")).toBeTruthy();
  // One project needs no heading to name it.
  expect(within(list).queryByRole("heading")).toBeNull();
});

it("says so when the project has none open", async () => {
  open = [];
  show();
  expect(await screen.findByText("No open pull requests")).toBeTruthy();
});

it("asks for a row's pull request in the panel, not on a screen of its own", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: /Polish the picker, #2, / }));
  expect(onOpen).toHaveBeenCalledWith(2);
});

it("shows the pull request asked for in the list's place, under the way back to the list", () => {
  show(2);
  expect(screen.getByTestId("page").textContent).toBe("studio#2");
  expect(screen.queryByRole("region", { name: "studio pull requests" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pull requests" }));
  expect(onOpen).toHaveBeenCalledWith(null);
});
