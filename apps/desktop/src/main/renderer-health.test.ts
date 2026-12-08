import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { app, BrowserWindow, dialog, shell, type IpcMain } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rendererLogPath } from "../shared/crash-log";
import { installRendererErrors, readReport, watchWindow } from "./renderer-health";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: new EventEmitter(),
    BrowserWindow: { getAllWindows: vi.fn(() => []) },
    dialog: { showMessageBox: vi.fn() },
    shell: { showItemInFolder: vi.fn(), openPath: vi.fn(async () => "") },
  };
});

const made: string[] = [];
let log: string;
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const dir = mkdtempSync(join(tmpdir(), "openorc-renderer-health-"));
  made.push(dir);
  log = rendererLogPath(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  (app as unknown as EventEmitter).removeAllListeners();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const written = () => (existsSync(log) ? readFileSync(log, "utf8") : "");

const appUrl = "file:///Applications/OpenOrc.app/Contents/Resources/app.asar/out/renderer/index.html";
function ipcFixture(now = () => 0) {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => void>();
  const ipc = { on: (channel: string, handler: (event: unknown, ...args: unknown[]) => void) => handlers.set(channel, handler) };
  installRendererErrors(ipc as unknown as Pick<IpcMain, "on">, { isAppOrigin: (url) => url === appUrl, log, version: "0.1.0-beta.8", now });
  const mainFrame = { url: appUrl };
  const fromApp = { senderFrame: mainFrame, sender: { id: 3, mainFrame } };
  const send = (channel: string, event: unknown, ...args: unknown[]) => handlers.get(channel)?.(event, ...args);
  return { send, fromApp, mainFrame };
}

function windowFixture({ platform = "darwin", opened }: { platform?: string; opened?: string } = {}) {
  const contents = Object.assign(new EventEmitter(), { id: 7, reload: vi.fn() });
  const win = Object.assign(new EventEmitter(), { webContents: contents, isDestroyed: vi.fn(() => false), close: vi.fn() });
  watchWindow(win as unknown as BrowserWindow, { log, version: "0.1.0-beta.8", platform, opened });
  vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([win as unknown as BrowserWindow]);
  return { win, contents };
}
/** How main's own entries about the fixture's window begin. */
const theWindow = "The window (OpenOrc 0.1.0-beta.8, darwin; window 7)";

it("writes a report from the app window to renderer.log, beside the core's", () => {
  const { send, fromApp } = ipcFixture();
  send("renderer:error", fromApp, {
    kind: "caught",
    where: "thread",
    route: "thread:t1",
    message: "Cannot read properties of undefined (reading 'title')",
    stack: "TypeError: Cannot read properties of undefined (reading 'title')\n    at ThreadHeader (index.js:1:2)",
    componentStack: "\n    at ThreadHeader\n    at ThreadView",
  });
  expect(log).toMatch(/logs[/\\]renderer\.log$/);
  expect(written()).toMatch(
    /^\[.+\] The window \(OpenOrc 0\.1\.0-beta\.8, \w+; window 3\) hit an error a boundary caught in thread on thread:t1: Cannot read properties of undefined \(reading 'title'\)\nTypeError: .+\n {4}at ThreadHeader \(index\.js:1:2\)\nComponent stack:\n {4}at ThreadHeader\n {4}at ThreadView\n\n$/,
  );
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("[renderer] The window (OpenOrc 0.1.0-beta.8"));
});

it("hears only the app's own main frame", () => {
  const { send, mainFrame } = ipcFixture();
  const report = { kind: "window", where: "window", message: "boom" };
  // An MCP App or a preview inside the window, a page that is not the app's, and a frame already gone.
  send("renderer:error", { senderFrame: { url: appUrl }, sender: { mainFrame } }, report);
  send("renderer:error", { senderFrame: { url: "https://example.com/" }, sender: { mainFrame: { url: "https://example.com/" } } }, report);
  send("renderer:error", { senderFrame: null, sender: { mainFrame } }, report);
  send("renderer:revealLog", { senderFrame: { url: "https://example.com/" }, sender: { mainFrame: { url: "https://example.com/" } } });
  expect(written()).toBe("");
  expect(shell.showItemInFolder).not.toHaveBeenCalled();
  expect(shell.openPath).not.toHaveBeenCalled();
});

it("reads the report as bounded text and nothing else", () => {
  expect(readReport(null)).toBeNull();
  expect(readReport("boom")).toBeNull();
  expect(readReport({ kind: "fatal", where: "thread", message: "boom" })).toBeNull();
  expect(readReport({ kind: "caught", where: "thread", message: "  " })).toBeNull();
  expect(readReport({ kind: "caught", where: { toString: () => "x" }, message: "boom" })).toBeNull();
  const report = readReport({ kind: "caught", where: "w".repeat(500), message: "m".repeat(10_000), stack: 42, componentStack: "c".repeat(20_000), route: ["thread:t1"], extra: "dropped" });
  expect(report).toEqual({ kind: "caught", where: `${"w".repeat(200)}…`, message: `${"m".repeat(4_000)}…`, componentStack: `${"c".repeat(16_000)}…` });
});

it("keeps a minute's reports to a number, saying so once, then hears the next minute's", () => {
  let now = 0;
  const { send, fromApp } = ipcFixture(() => now);
  for (let index = 0; index < 40; index++) send("renderer:error", fromApp, { kind: "rejection", where: "promise", message: `failure ${index}` });
  expect(written().match(/hit an unhandled promise rejection/g)).toHaveLength(30);
  expect(written().match(/more than 30 errors in a minute/g)).toHaveLength(1);
  now = 60_000;
  send("renderer:error", fromApp, { kind: "rejection", where: "promise", message: "a minute later" });
  expect(written()).toContain("in promise: a minute later");
});

it("shows the log main keeps, never a path the window names", () => {
  const { send, fromApp } = ipcFixture();
  send("renderer:revealLog", fromApp, "/etc/passwd");
  // No log yet: its folder, made for the purpose.
  expect(shell.openPath).toHaveBeenCalledWith(dirname(log));
  expect(existsSync(dirname(log))).toBe(true);
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, "");
  send("renderer:revealLog", fromApp);
  expect(shell.showItemInFolder).toHaveBeenCalledWith(log);
  expect(shell.showItemInFolder).toHaveBeenCalledTimes(1);
});

it("writes down a renderer that stopped and asks to reload the empty window", async () => {
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: false });
  const { win, contents } = windowFixture();
  contents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 11 });
  expect(written()).toContain(`${theWindow} lost its renderer (crashed, exit code 11).`);
  expect(dialog.showMessageBox).toHaveBeenCalledWith(
    win,
    expect.objectContaining({ message: "OpenOrc's window stopped", detail: expect.stringContaining(`stopped (crashed)`) as string, buttons: ["Reload", "Close window"], cancelId: 0 }),
  );
  expect(dialog.showMessageBox).toHaveBeenCalledWith(win, expect.objectContaining({ detail: expect.stringContaining(log) as string }));
  await vi.waitFor(() => expect(contents.reload).toHaveBeenCalledOnce());
  expect(win.close).not.toHaveBeenCalled();
});

it("closes the window when the person would rather, and asks once however often it stops meanwhile", async () => {
  let answer: (value: { response: number; checkboxChecked: boolean }) => void = () => {};
  vi.mocked(dialog.showMessageBox).mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const { win, contents } = windowFixture();
  contents.emit("render-process-gone", {}, { reason: "oom", exitCode: 5 });
  contents.emit("render-process-gone", {}, { reason: "oom", exitCode: 5 });
  expect(dialog.showMessageBox).toHaveBeenCalledOnce();
  answer({ response: 1, checkboxChecked: false });
  await vi.waitFor(() => expect(win.close).toHaveBeenCalledOnce());
  expect(contents.reload).not.toHaveBeenCalled();
});

it("offers to quit, not close, where closing the last window quits, and reloads when the question is dismissed", async () => {
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: false });
  const { win, contents } = windowFixture({ platform: "win32", opened: "thread:t1" });
  contents.emit("render-process-gone", {}, { reason: "oom", exitCode: 5 });
  expect(written()).toContain("The window (OpenOrc 0.1.0-beta.8, win32; window 7, opened on thread:t1) lost its renderer (oom, exit code 5).");
  // Escape and closing the question answer with cancelId.
  expect(dialog.showMessageBox).toHaveBeenLastCalledWith(win, expect.objectContaining({ buttons: ["Reload", "Quit OpenOrc"], cancelId: 0 }));
  expect(dialog.showMessageBox).toHaveBeenLastCalledWith(win, expect.objectContaining({ detail: expect.stringContaining("quitting stops them") as string }));
  await vi.waitFor(() => expect(contents.reload).toHaveBeenCalledOnce());
  // With another window open, closing this one quits nothing.
  const other = { isDestroyed: () => false };
  vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([win, other] as unknown as BrowserWindow[]);
  contents.emit("render-process-gone", {}, { reason: "oom", exitCode: 5 });
  await vi.waitFor(() => expect(dialog.showMessageBox).toHaveBeenCalledTimes(2));
  expect(dialog.showMessageBox).toHaveBeenLastCalledWith(win, expect.objectContaining({ buttons: ["Reload", "Close window"], detail: expect.not.stringContaining("quitting") as string }));
});

it("lets a clean exit, a quit and a window already gone pass without asking", () => {
  const first = windowFixture();
  first.contents.emit("render-process-gone", {}, { reason: "clean-exit", exitCode: 0 });
  expect(written()).toBe("");
  const gone = windowFixture();
  gone.win.isDestroyed.mockReturnValue(true);
  gone.contents.emit("render-process-gone", {}, { reason: "killed", exitCode: 9 });
  (app as unknown as EventEmitter).emit("before-quit");
  first.contents.emit("render-process-gone", {}, { reason: "killed", exitCode: 9 });
  expect(written().match(/lost its renderer \(killed, exit code 9\)/g)).toHaveLength(2);
  expect(dialog.showMessageBox).not.toHaveBeenCalled();
});

it("writes down a hang, a failed load and a failed preload, but not a load the next one replaced", () => {
  const { win, contents } = windowFixture();
  win.emit("unresponsive");
  win.emit("responsive");
  contents.emit("did-fail-load", {}, -3, "ERR_ABORTED", appUrl, true);
  contents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://example.com/", false);
  contents.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", appUrl, true);
  contents.emit("preload-error", {}, "/app/out/preload/index.js", new Error("Cannot find module 'electron/renderer'"));
  const entries = written();
  expect(entries).toContain(`${theWindow} stopped responding.`);
  expect(entries).toContain(`${theWindow} is responding again.`);
  expect(entries).toContain(`${theWindow} could not load ${appUrl}: ERR_FILE_NOT_FOUND (-6).`);
  expect(entries).not.toContain("ERR_ABORTED");
  expect(entries).not.toContain("example.com");
  expect(entries).toContain(`${theWindow} could not run its preload /app/out/preload/index.js:\nError: Cannot find module 'electron/renderer'`);
});

it("writes down a GPU process that stopped, which leaves windows blank too", () => {
  ipcFixture();
  (app as unknown as EventEmitter).emit("child-process-gone", {}, { type: "GPU", reason: "crashed", exitCode: 139 });
  (app as unknown as EventEmitter).emit("child-process-gone", {}, { type: "Utility", reason: "crashed", exitCode: 1 });
  (app as unknown as EventEmitter).emit("child-process-gone", {}, { type: "GPU", reason: "clean-exit", exitCode: 0 });
  expect(written().match(/stopped/g)).toHaveLength(1);
  expect(written()).toContain(`The GPU process (OpenOrc 0.1.0-beta.8, ${process.platform}) stopped (crashed, exit code 139).`);
});
