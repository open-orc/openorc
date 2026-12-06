import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PullRequestThread } from "@openorc/protocol";
import type { OpenOrcApi } from "../../../shared/types";
import { PullRequestThreadNote } from "./PullRequestThreadNote";

vi.mock("./PullRequestText", () => ({ PullRequestText: ({ children }: { children: string }) => <p>{children}</p> }));
// The core's answer for a picture it was asked to keep: where it is kept. One it was not asked for has no answer.
const useRpc = vi.hoisted(() =>
  vi.fn((_method: string, { url }: { url: string }, { enabled }: { enabled: boolean }) => ({ data: enabled ? { kind: "image", url: `openorc-file://kept?from=${url}` } : undefined })),
);
vi.mock("../lib/client", () => ({ useRpc }));

const thread = (where: Partial<PullRequestThread> = {}): PullRequestThread => ({
  id: "thread",
  path: "src/app.ts",
  line: 12,
  side: "new",
  startLine: null,
  startSide: null,
  originalLine: 12,
  outdated: false,
  resolved: false,
  comments: [
    { id: "first", author: "rini", body: "Name this constant.", createdAt: 0, url: "https://github.com/acme/app/pull/7#discussion_r1" },
    { id: "second", author: "theo", body: "Done in the next commit.", createdAt: 1, url: "https://github.com/acme/app/pull/7#discussion_r2" },
  ],
  ...where,
});

afterEach(cleanup);

it("shows everything said in an open conversation, oldest first, and opens it on GitHub", () => {
  const openExternal = vi.fn();
  const api = window.openorc;
  window.openorc = { openExternal } as unknown as OpenOrcApi;
  render(<PullRequestThreadNote projectId="project" thread={thread({ startLine: 10, startSide: "new" })} faces={{}} />);
  window.openorc = api;
  const said = screen.getAllByText(/constant|next commit/).map((line) => line.textContent);
  expect(said).toEqual(["Name this constant.", "Done in the next commit."]);
  expect(screen.getByText("Lines 10-12")).toBeTruthy();
  window.openorc = { openExternal } as unknown as OpenOrcApi;
  fireEvent.click(screen.getByRole("button", { name: "Open the conversation on GitHub" }));
  window.openorc = api;
  expect(openExternal).toHaveBeenCalledWith("https://github.com/acme/app/pull/7#discussion_r1");
});

it("folds a settled conversation to its first words until it is opened", () => {
  render(<PullRequestThreadNote projectId="project" thread={thread({ resolved: true, outdated: true, line: null })} faces={{}} />);
  const fold = screen.getByRole("button", { expanded: false });
  expect(fold.textContent).toContain("Resolved · Outdated · line 12");
  expect(fold.textContent).toContain("rini: Name this constant.");
  expect(screen.queryByText("Done in the next commit.")).toBeNull();
  fireEvent.click(fold);
  expect(screen.getByText("Done in the next commit.")).toBeTruthy();
});

it("names its file when it stands apart from the changes", () => {
  render(<PullRequestThreadNote projectId="project" thread={thread()} faces={{}} named />);
  expect(screen.getByText("src/app.ts")).toBeTruthy();
});

it("shows each person's picture from where the core keeps it, never from GitHub itself", () => {
  const rini = "https://avatars.githubusercontent.com/u/1?s=64&v=4";
  const { container } = render(<PullRequestThreadNote projectId="project" thread={thread()} faces={{ rini, theo: "https://example.com/theo.png" }} />);
  expect(useRpc).toHaveBeenCalledWith("pulls.media", { projectId: "project", url: rini }, expect.objectContaining({ enabled: true }));
  expect([...container.querySelectorAll(".pull-face img")].map((face) => face.getAttribute("src"))).toEqual([`openorc-file://kept?from=${rini}`]);
  expect([...container.querySelectorAll(".pull-face")].map((face) => face.textContent)).toEqual(["R", "T"]);
});
