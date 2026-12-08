import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { app, BrowserWindow, dialog, shell, type IpcMain, type IpcMainEvent } from "electron";
import { appendCrashLog } from "../shared/crash-log";
import type { RendererErrorKind, RendererErrorReport } from "../shared/types";

/** How each kind of report reads in the log. A kind main does not know is no report. */
const KINDS: Record<RendererErrorKind, string> = {
  caught: "an error a boundary caught",
  uncaught: "an error nothing caught",
  window: "an uncaught error",
  rejection: "an unhandled promise rejection",
  recoverable: "an error React recovered from",
  startup: "an error while starting",
};

/** The longest each reported field is kept. A report is the page's word, so main bounds it whatever the page sends. */
const FIELD_CHARS = { where: 200, route: 500, message: 4_000, stack: 16_000, componentStack: 16_000 } as const;

/** Reports kept per minute across windows. A page caught in a loop would otherwise push everything older out of the log. */
const REPORTS_PER_MINUTE = 30;

function text(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/** A report as main will write it, read field by field from whatever the page sent; null for anything else. */
export function readReport(payload: unknown): RendererErrorReport | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  const kind = typeof value["kind"] === "string" && Object.hasOwn(KINDS, value["kind"]) ? (value["kind"] as RendererErrorKind) : null;
  const where = text(value["where"], FIELD_CHARS.where);
  const message = text(value["message"], FIELD_CHARS.message);
  if (!kind || !where || !message) return null;
  const report: RendererErrorReport = { kind, where, message };
  for (const field of ["route", "stack", "componentStack"] as const) {
    const kept = text(value[field], FIELD_CHARS[field]);
    if (kept) report[field] = kept;
  }
  return report;
}

/** Which app and window an entry is about, alike for the page's reports and main's own. */
interface EntryFrom {
  version: string;
  /** The window's web contents, which keep their id across reloads. */
  id?: number;
  /** The route a window opened on; the app's first window has none. */
  opened?: string;
  platform?: string;
}

/** How an entry starts: the window, with the app's version and platform, then which window it is. */
function windowLabel({ version, id, opened, platform = process.platform }: EntryFrom): string {
  const which = id === undefined ? "" : `; window ${id}${opened ? `, opened on ${opened}` : ""}`;
  return `The window (OpenOrc ${version}, ${platform}${which})`;
}

/** One renderer log entry: what failed, where, on which screen, then the stacks that say how it got there. */
export function reportEntry(report: RendererErrorReport, from: EntryFrom): string {
  const on = report.route ? ` on ${report.route}` : "";
  const lines = [`${windowLabel(from)} hit ${KINDS[report.kind]} in ${report.where}${on}: ${report.message}`];
  if (report.stack) lines.push(report.stack);
  if (report.componentStack) lines.push(`Component stack:${report.componentStack}`);
  return lines.join("\n");
}

function note(log: string, entry: string): void {
  console.error(`[renderer] ${entry}`);
  appendCrashLog(log, entry);
}

/** The log's own file when there is one; otherwise its folder, made if need be, which also holds the core's log. */
function revealLog(log: string): void {
  if (existsSync(log)) return shell.showItemInFolder(log);
  try {
    mkdirSync(dirname(log), { recursive: true });
  } catch {
    // Opening the folder below says no more than this would.
  }
  void shell.openPath(dirname(log));
}

/**
 * Hears the window's own reports and its request to see the log. Only an app window's main frame is heard: an MCP App
 * or a preview shares the session, and must not write into the log or open anything. The report is read as text and
 * bounded; the log's path is main's alone. A GPU process that stops goes to the same log, since a window it drew then
 * shows nothing.
 */
export function installRendererErrors(ipc: Pick<IpcMain, "on">, options: { isAppOrigin: (url: string) => boolean; log: string; version: string; now?: () => number }): void {
  const now = options.now ?? Date.now;
  const fromApp = ({ senderFrame, sender }: IpcMainEvent) => senderFrame !== null && senderFrame === sender.mainFrame && options.isAppOrigin(senderFrame.url);
  let minute = { start: -Infinity, count: 0 };
  ipc.on("renderer:error", (event, payload: unknown) => {
    if (!fromApp(event)) return;
    const report = readReport(payload);
    if (!report) return;
    if (now() - minute.start >= 60_000) minute = { start: now(), count: 0 };
    minute.count += 1;
    if (minute.count === REPORTS_PER_MINUTE + 1) note(options.log, `The window reported more than ${REPORTS_PER_MINUTE} errors in a minute. The rest of that minute's are left out.`);
    if (minute.count > REPORTS_PER_MINUTE) return;
    note(options.log, reportEntry(report, { version: options.version, id: event.sender.id }));
  });
  ipc.on("renderer:revealLog", (event) => {
    if (fromApp(event)) revealLog(options.log);
  });
  app.on("child-process-gone", (_event, details) => {
    if (details.type === "GPU" && details.reason !== "clean-exit")
      note(options.log, `The GPU process (OpenOrc ${options.version}, ${process.platform}) stopped (${details.reason}, exit code ${details.exitCode}).`);
  });
}

/**
 * Reload, or close the window. Off a Mac, closing the last window quits OpenOrc, which stops its shells and agents, so
 * there the choice says so. Dismissing the question reloads: an empty window is no use, and quitting is never by default.
 */
async function askToReload(win: BrowserWindow, reason: string, log: string, platform: string): Promise<void> {
  const quits = platform !== "darwin" && BrowserWindow.getAllWindows().every((other) => other === win || other.isDestroyed());
  const kept = quits ? "Agents and shells keep running while it reloads; quitting stops them." : "Agents and shells keep running.";
  const detail = `The window's page stopped (${reason}), so it shows nothing until it loads again. ${kept} What happened is in:\n${log}`;
  const buttons = ["Reload", quits ? "Quit OpenOrc" : "Close window"];
  const { response } = await dialog.showMessageBox(win, { type: "error", message: "OpenOrc's window stopped", detail, buttons, defaultId: 0, cancelId: 0 });
  if (win.isDestroyed()) return;
  if (response === 0) win.webContents.reload();
  else win.close();
}

/**
 * Writes down what leaves a window blank that the page itself cannot report: its renderer stopping, hanging, failing to
 * load, or its preload failing. A renderer that stopped by itself leaves an empty window, so the person is asked to
 * reload it; one that exited cleanly or went with the app quitting is no news.
 */
export function watchWindow(win: BrowserWindow, { log, ...from }: Omit<EntryFrom, "id"> & { log: string }): void {
  // The app quitting closes its windows, and their renderers with them; none of that is a window that stopped.
  let quitting = false;
  const quit = () => {
    quitting = true;
  };
  app.once("before-quit", quit);
  win.once("closed", () => app.off("before-quit", quit));
  const contents = win.webContents;
  const who = windowLabel({ ...from, id: contents.id });
  let asking = false;
  contents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit") return;
    note(log, `${who} lost its renderer (${details.reason}, exit code ${details.exitCode}).`);
    if (quitting || asking || win.isDestroyed()) return;
    asking = true;
    void askToReload(win, details.reason, log, from.platform ?? process.platform).finally(() => {
      asking = false;
    });
  });
  win.on("unresponsive", () => note(log, `${who} stopped responding.`));
  win.on("responsive", () => note(log, `${who} is responding again.`));
  contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    // -3 is ERR_ABORTED: a load that the next one, such as a reload, replaced.
    if (isMainFrame && errorCode !== -3) note(log, `${who} could not load ${validatedURL}: ${errorDescription} (${errorCode}).`);
  });
  contents.on("preload-error", (_event, preloadPath, error) => note(log, `${who} could not run its preload ${preloadPath}:\n${error.stack ?? error.message}`));
}
