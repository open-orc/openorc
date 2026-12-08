import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OpenOrcApi } from "../../../shared/types";
import { setReportedRoute, showCrashNotice } from "../lib/renderer-errors";
import { ErrorBoundary, RootFailure } from "./ErrorBoundary";

const bridge = vi.hoisted(() => ({ platform: "darwin", reportError: vi.fn(), revealLog: vi.fn() }));
vi.hoisted(() => Object.assign(window, { openorc: bridge }));

beforeEach(() => {
  bridge.reportError.mockReset();
  bridge.revealLog.mockReset();
  // React and the reporter both write a caught error to the console.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.assign(window, { openorc: bridge });
});

/** Throws its own words until told otherwise. Each test uses new words: the reporter leaves out a repeat. */
const fragile = { failing: true };
function Fragile({ words }: { words: string }) {
  if (fragile.failing) throw new Error(words);
  return <p>{words} shown</p>;
}
beforeEach(() => {
  fragile.failing = true;
});

it("says what failed in its own words in the part's place", () => {
  render(
    <ErrorBoundary where="thread" title="Could not show this thread">
      <Fragile words="Cannot read properties of undefined (reading 'title')" />
    </ErrorBoundary>,
  );
  expect(screen.getByText("Could not show this thread")).toBeTruthy();
  expect(screen.getByText("Cannot read properties of undefined (reading 'title')")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy details" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show log" })).toBeTruthy();
});

it("draws the part again on Try again, once it can be", () => {
  render(
    <ErrorBoundary where="panel:terminal" title="Could not show this panel">
      <Fragile words="Terminal renderer failed" />
    </ErrorBoundary>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Terminal renderer failed")).toBeTruthy();
  fragile.failing = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Terminal renderer failed shown")).toBeTruthy();
  expect(screen.queryByText("Could not show this panel")).toBeNull();
});

it("tries again by itself when what it draws for changes, and not before", () => {
  const view = (threadId: string) => (
    <ErrorBoundary where="thread" title="Could not show this thread" resetKeys={[threadId]}>
      <Fragile words="Thread view failed" />
    </ErrorBoundary>
  );
  const { rerender } = render(view("t1"));
  fragile.failing = false;
  rerender(view("t1"));
  expect(screen.getByText("Could not show this thread")).toBeTruthy();
  rerender(view("t2"));
  expect(screen.getByText("Thread view failed shown")).toBeTruthy();
});

it("writes the failure to the log once, with where it was and the components above it", () => {
  render(
    <ErrorBoundary where="settings:data" title="Could not show these settings">
      <Fragile words="Data settings failed" />
    </ErrorBoundary>,
  );
  expect(bridge.reportError).toHaveBeenCalledOnce();
  const [report] = bridge.reportError.mock.calls[0] as [Parameters<OpenOrcApi["reportError"]>[0]];
  expect(report).toMatchObject({ kind: "caught", where: "settings:data", message: "Data settings failed" });
  expect(report.stack).toContain("Data settings failed");
  expect(report.componentStack).toContain("Fragile");
});

it("copies where it failed, on what and which screen, the stack and the components, and shows the log main keeps", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  setReportedRoute("thread:t1");
  render(
    <ErrorBoundary where="transcript" title="Could not show this conversation">
      <Fragile words="Transcript failed" />
    </ErrorBoundary>,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
  expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Where: transcript\nApp: OpenOrc, darwin\nRoute: thread:t1\nError: Transcript failed\n[\s\S]*Component stack:[\s\S]*Fragile/));
  expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show log" }));
  expect(bridge.revealLog).toHaveBeenCalledOnce();
});

it("offers to reload the window, not to try again, when the part's code could not be fetched", () => {
  // React.lazy keeps a failed import and throws it again on every draw.
  function Unfetched(): never {
    throw new TypeError("Failed to fetch dynamically imported module: file:///app/out/renderer/assets/BrowserPanel-x.js");
  }
  render(
    <ErrorBoundary where="panel:browser" title="Could not show this panel">
      <Unfetched />
    </ErrorBoundary>,
  );
  expect(screen.getByRole("button", { name: "Reload window" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.getByRole("button", { name: "Copy details" })).toBeTruthy();
});

it("closes what it holds when told to, as a dialog whose store would otherwise keep it open", () => {
  const onError = vi.fn();
  render(
    <ErrorBoundary where="dialog:move-thread" onError={onError}>
      <Fragile words="Move dialog failed" />
    </ErrorBoundary>,
  );
  expect(onError).toHaveBeenCalledOnce();
  expect(bridge.reportError).toHaveBeenCalledWith(expect.objectContaining({ where: "dialog:move-thread" }));
});

it("leaves nothing behind a part with no title, as a dialog, and still reports it", () => {
  const { container } = render(
    <div>
      <ErrorBoundary where="dialog:new-file">
        <Fragile words="Dialog failed" />
      </ErrorBoundary>
    </div>,
  );
  expect(container.firstElementChild?.childElementCount).toBe(0);
  expect(bridge.reportError).toHaveBeenCalledWith(expect.objectContaining({ where: "dialog:new-file", message: "Dialog failed" }));
});

it("works without the bridge, as in the design preview, and offers no Show log there", () => {
  Reflect.deleteProperty(window, "openorc");
  render(
    <ErrorBoundary where="sidebar:list" title="Could not show this list">
      <Fragile words="List failed without a bridge" />
    </ErrorBoundary>,
  );
  expect(screen.getByText("List failed without a bridge")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Show log" })).toBeNull();
});

it("says the whole window failed, with Reload window as its one ink pill", () => {
  render(<RootFailure failure={{ message: "Rendered more hooks than during the previous render.", details: "Where: root" }} />);
  expect(screen.getByRole("alert").textContent).toContain("OpenOrc ran into a problem");
  expect(screen.getByText("Rendered more hooks than during the previous render.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reload window" }).className).toContain("ink-pill");
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(document.querySelectorAll(".ink-pill")).toHaveLength(1);
});

it("writes a plain notice into the page when React itself could not run", () => {
  const root = document.createElement("div");
  root.append(document.createElement("span"));
  showCrashNotice(root, "OpenOrc could not start", new TypeError("Cannot read properties of undefined (reading 'connectBridge')"));
  expect(root.querySelector("[role=alert]")?.textContent).toContain("OpenOrc could not start");
  expect(root.textContent).toContain("Cannot read properties of undefined (reading 'connectBridge')");
  expect(root.querySelector(".drag-region")).toBeTruthy();
  const buttons = [...root.querySelectorAll("button")];
  expect(buttons.map((button) => button.textContent)).toEqual(["Reload window", "Show log"]);
  buttons[1]?.click();
  expect(bridge.revealLog).toHaveBeenCalledOnce();
});
