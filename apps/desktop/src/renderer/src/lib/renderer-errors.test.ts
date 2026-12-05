import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RendererErrorReport } from "../../../shared/types";
import { createErrorReporter, describeError } from "./renderer-errors";

// The reporter installed on the window keeps its state in the module, so each test loads its own.
beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function reporter() {
  let now = 0;
  const sent: RendererErrorReport[] = [];
  const log = vi.fn();
  const { report, setRoute } = createErrorReporter({ send: (entry) => sent.push(entry), log, now: () => now });
  return { report, setRoute, sent, log, later: (ms: number) => (now += ms) };
}

it("reads an error's own words, whatever was thrown", () => {
  const error = new TypeError("Cannot read properties of undefined (reading 'title')");
  expect(describeError(error)).toEqual({ message: error.message, stack: error.stack });
  expect(describeError(new RangeError(""))).toMatchObject({ message: "RangeError" });
  // An RPC failure arrives as a plain object, and one from another frame fails instanceof.
  expect(describeError({ message: "Thread not found", code: 404 })).toEqual({ message: "Thread not found" });
  expect(describeError("lost the bridge")).toEqual({ message: "lost the bridge" });
  expect(describeError(undefined)).toEqual({ message: "undefined" });
  expect(describeError("")).toEqual({ message: "Unknown error" });
  expect(describeError(Object.create(null))).toEqual({ message: "[object Object]" });
});

it("sends each error once with where it happened and the route on screen", () => {
  const { report, setRoute, sent, log } = reporter();
  setRoute("thread:t1");
  const error = new Error("Maximum update depth exceeded");
  expect(report({ kind: "caught", where: "thread", error, componentStack: "\n    at ThreadView" })).toBe(true);
  // React's own report and the window's carry the same error.
  expect(report({ kind: "window", where: "window", error })).toBe(false);
  expect(sent).toEqual([{ kind: "caught", where: "thread", message: "Maximum update depth exceeded", stack: error.stack, componentStack: "\n    at ThreadView", route: "thread:t1" }]);
  expect(log).toHaveBeenCalledOnce();
});

it("leaves out the same failure again within a few seconds, as from a loop", () => {
  const { report, sent, later } = reporter();
  report({ kind: "rejection", where: "promise", error: new Error("socket closed") });
  later(1_000);
  report({ kind: "rejection", where: "promise", error: new Error("socket closed") });
  report({ kind: "caught", where: "panel:terminal", error: new Error("socket closed") });
  // Still repeating: each repeat starts the wait again.
  later(4_500);
  report({ kind: "rejection", where: "promise", error: new Error("socket closed") });
  later(6_000);
  report({ kind: "rejection", where: "promise", error: new Error("socket closed") });
  expect(sent.map((entry) => entry.where)).toEqual(["promise", "panel:terminal", "promise"]);
});

it("sends at most a minute's worth, and bounds what it sends", () => {
  const { report, sent, later } = reporter();
  for (let index = 0; index < 25; index++) report({ kind: "window", where: "window", error: `failure ${index}` });
  expect(sent).toHaveLength(20);
  later(60_000);
  report({ kind: "window", where: "window", error: new Error("x".repeat(5_000)) });
  expect(sent).toHaveLength(21);
  expect(sent[20]?.message).toHaveLength(4_001);
});

it("never throws while reporting, with no bridge to send through", () => {
  const { report } = createErrorReporter({
    send: () => {
      throw new Error("An object could not be cloned.");
    },
    log: () => {},
  });
  expect(report({ kind: "caught", where: "thread", error: new Error("boom") })).toBe(true);
});

function windowFixture() {
  const reportError = vi.fn();
  const target = Object.assign(new EventTarget(), { document: { getElementById: () => null }, openorc: { reportError } });
  vi.stubGlobal("window", target);
  return { target, reportError };
}
const errorEvent = (message: string, error: unknown) => Object.assign(new Event("error"), { message, error });

it("reports what escapes React, as a startup failure until the app has started", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { target, reportError } = windowFixture();
  const { installErrorReporting, markAppStarted } = await import("./renderer-errors");
  const remove = installErrorReporting(target as unknown as Window);
  target.dispatchEvent(errorEvent("Uncaught ReferenceError: openorc is not defined", new ReferenceError("openorc is not defined")));
  markAppStarted();
  target.dispatchEvent(errorEvent("ResizeObserver loop completed with undelivered notifications.", null));
  target.dispatchEvent(errorEvent("Uncaught Error: clicked", new Error("clicked")));
  target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("fetch failed") }));
  remove();
  target.dispatchEvent(errorEvent("Uncaught Error: after", new Error("after")));
  expect(reportError.mock.calls.map(([entry]) => [entry.kind, entry.where, entry.message])).toEqual([
    ["startup", "startup", "openorc is not defined"],
    ["window", "window", "clicked"],
    ["rejection", "promise", "fetch failed"],
  ]);
});

it("sends nothing where the bridge has no reportError, as in the design preview", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("window", { openorc: { platform: "darwin" } });
  const { reportRendererError } = await import("./renderer-errors");
  expect(reportRendererError({ kind: "caught", where: "thread", error: new Error("boom") })).toBe(true);
});
