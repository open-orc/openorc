import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { LocalServer, OpenPull, ProjectOpenPulls } from "@openorc/protocol";
import { PullsSection, ServersSection, usePullBrief } from "./DashboardSide";

const stop = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => ({ servers: [] as unknown[], pulls: { data: undefined as unknown, error: null as Error | null } }));
/** What each of the Dashboard's reads answers; any other read has nothing yet. */
const answers = (): Record<string, object> => ({ "servers.list": { data: read.servers }, "pulls.open": read.pulls });
vi.mock("../../lib/client", () => ({
  useRpc: (method: string) => answers()[method] ?? { data: undefined },
  useRpcMutation: () => ({ mutate: stop, isPending: false }),
}));
vi.mock("../../lib/space-queries", () => ({ useInSpace: () => () => true }));

const server = (pid: number, port: number, name: string): LocalServer => ({
  pid,
  port,
  name,
  command: `${name} --port ${port}`,
  startedAt: 1,
  memoryBytes: 64 * 1_048_576,
  cpuPercent: 2,
  projectId: "project-1",
  threadId: null,
});
const pull = (number: number): OpenPull => ({
  number,
  title: `Pull ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  isDraft: false,
  updatedAt: number,
  reviewDecision: null,
  yours: true,
  askedOfYou: false,
  checks: [],
  mergeable: true,
});
const open = (...numbers: number[]): ProjectOpenPulls[] => [{ projectId: "project-1", repository: "github.com/acme/app", total: numbers.length, pulls: numbers.map(pull) }];

/** The Pull requests list as the Dashboard draws it from its read. */
function Pulls() {
  const pulls = usePullBrief(null);
  return <PullsSection listed={pulls.listed} open={pulls.open} failure={pulls.failure} />;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(read, { servers: [], pulls: { data: undefined, error: null } });
});

test("Stop on a server's row stops that server and no other", () => {
  read.servers = [server(4242, 5173, "Vite"), server(5151, 3000, "Next.js")];
  render(<ServersSection projectId={null} />);
  fireEvent.click(screen.getByRole("button", { name: "Stop Vite on port 5173" }));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledWith({ pid: 4242 });
});

test("a read GitHub did not answer says why where the pull requests would be, over what was last listed", () => {
  read.pulls = { data: undefined, error: new Error("Sign in to GitHub first: run gh auth login in a terminal.") };
  const { rerender } = render(<Pulls />);
  expect(screen.getByRole("heading", { name: "Pull requests" })).toBeTruthy();
  expect(screen.getByText("Sign in to GitHub first: run gh auth login in a terminal.")).toBeTruthy();

  read.pulls = { data: open(7), error: new Error("GitHub could not be reached.") };
  rerender(<Pulls />);
  expect(screen.getByText("GitHub could not be reached.")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Pull 7/ })).toBeTruthy();
});

test("with no pull request open and nothing wrong, the list is not drawn", () => {
  read.pulls = { data: open(), error: null };
  const { container } = render(<Pulls />);
  expect(container.innerHTML).toBe("");
});
