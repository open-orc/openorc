import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import type { RendererErrorReport } from "../../shared/types";
import { failureContext, startApp } from "./lib/renderer-errors";

const bridge = vi.hoisted(() => ({ platform: "darwin", reportError: vi.fn<(report: RendererErrorReport) => void>(), updates: { version: vi.fn(async () => "0.1.0-beta.8") } }));
vi.hoisted(() => Object.assign(window, { openorc: bridge }));

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** The modules a file imports for their values, as a bundle runs them before the file's own code. */
const staticImports = (path: string) => [...readFileSync(path, "utf8").matchAll(/^import\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)].map((match) => match[1]);

it("imports only the reporter, which imports nothing for its values, so the window hears errors before the app's modules run", () => {
  expect(staticImports("src/renderer/src/main.tsx")).toEqual(["./lib/renderer-errors"]);
  expect(staticImports("src/renderer/src/lib/renderer-errors.ts")).toEqual([]);
  // The app itself, which main.tsx loads only once the reporter listens, imports plenty.
  expect(staticImports("src/renderer/src/start.tsx")).toContain("./App");
});

it("listens before it loads the app, and says the app could not start when a module of it fails while loading", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  const heardWhileLoading: string[] = [];
  await startApp(async () => {
    window.dispatchEvent(new ErrorEvent("error", { message: "Uncaught TypeError: theme", error: new TypeError("Cannot read properties of null (reading 'getItem')") }));
    heardWhileLoading.push(...bridge.reportError.mock.calls.map(([report]) => report.message));
    throw new TypeError("Failed to fetch dynamically imported module: file:///app/out/renderer/assets/start-x.js");
  });
  expect(heardWhileLoading).toEqual(["Cannot read properties of null (reading 'getItem')"]);
  expect(bridge.reportError).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "startup", where: "startup", message: expect.stringContaining("Failed to fetch") as string }));
  expect(root.querySelector("[role=alert]")?.textContent).toContain("OpenOrc could not start");
  expect(root.textContent).toContain("Failed to fetch dynamically imported module");
  // Copy details names the version main gave.
  expect(failureContext()).toEqual(["App: OpenOrc 0.1.0-beta.8, darwin"]);
});
