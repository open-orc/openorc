import type { RendererErrorKind, RendererErrorReport } from "../../../shared/types";

/*
 * The window's error reporter. It imports nothing of the app's, so main.tsx can install it before any of the app's
 * modules run, and it still works when they are what failed.
 */

/** The longest each field is sent. Main bounds them again; this keeps a runaway stack off the channel. */
const FIELD_CHARS = { message: 4_000, stack: 16_000, componentStack: 16_000 } as const;
/** The same error again this soon is the same failure, as in a render loop, and goes unreported. */
const REPEAT_MS = 5_000;
/** Reports sent per minute. Past that, a loop would only push older entries out of the log. */
const REPORTS_PER_MINUTE = 20;
/** How many recent errors are remembered for the repeat check. */
const REMEMBERED = 200;

export interface ErrorReportInput {
  kind: RendererErrorKind;
  /** The part of the app that failed, as "thread" or "settings:data". */
  where: string;
  error: unknown;
  componentStack?: string | null;
}

const capped = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)}…` : text);

/** An error's own words and stack, whatever was thrown: an Error, one from another frame, a string, anything. */
export function describeError(error: unknown): { message: string; stack?: string } {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    const name = "name" in error && typeof error.name === "string" ? error.name : "Error";
    const stack = "stack" in error && typeof error.stack === "string" ? error.stack : undefined;
    return { message: error.message || name, ...(stack ? { stack } : {}) };
  }
  let message: string;
  try {
    message = String(error);
  } catch {
    message = Object.prototype.toString.call(error);
  }
  return { message: message || "Unknown error" };
}

/**
 * Sends each error once. The same object never twice, as when React's report and the window's both carry it, and the
 * same words from the same place not again within a few seconds; a minute's reports are capped. Never throws: it runs
 * where an error is already being handled.
 */
export function createErrorReporter({ send, log = console.error, now = Date.now }: { send: (report: RendererErrorReport) => void; log?: (...data: unknown[]) => void; now?: () => number }) {
  const seen = new WeakSet<object>();
  const recent = new Map<string, number>();
  let sent: number[] = [];
  let route: string | undefined;
  const report = ({ kind, where, error, componentStack }: ErrorReportInput): boolean => {
    if (typeof error === "object" && error !== null) {
      if (seen.has(error)) return false;
      seen.add(error);
    }
    const { message, stack } = describeError(error);
    const at = now();
    const key = `${where}\n${message}`;
    const last = recent.get(key);
    recent.delete(key);
    recent.set(key, at);
    if (recent.size > REMEMBERED) recent.delete(recent.keys().next().value as string);
    if (last !== undefined && at - last < REPEAT_MS) return false;
    sent = sent.filter((time) => at - time < 60_000);
    if (sent.length >= REPORTS_PER_MINUTE) return false;
    sent.push(at);
    const entry: RendererErrorReport = { kind, where, message: capped(message, FIELD_CHARS.message) };
    if (stack) entry.stack = capped(stack, FIELD_CHARS.stack);
    if (componentStack) entry.componentStack = capped(componentStack, FIELD_CHARS.componentStack);
    if (route) entry.route = route;
    try {
      log(`[openorc] ${kind} error in ${where}${route ? ` on ${route}` : ""}:`, error, ...(componentStack ? [componentStack] : []));
      send(entry);
    } catch {
      // Nowhere to report it: the failure goes on as it would have.
    }
    return true;
  };
  return {
    report,
    /** The route spec on screen, written with each report. */
    setRoute: (spec: string) => {
      route = spec;
    },
    route: () => route,
  };
}

const reporter = createErrorReporter({
  // The design preview and tests stub the bridge without this method.
  send: (report) => window.openorc?.reportError?.(report),
});

/** Writes an error to the renderer log through main, once. */
export const reportRendererError = reporter.report;
/** The route on screen, for the reports that follow. */
export const setReportedRoute = reporter.setRoute;

/** The version running, once main has said. */
let appVersion: string | undefined;

/** What a bug report needs beside the error, for Copy details: the app's version and platform, and the route on screen. */
export function failureContext(): string[] {
  const app = ["OpenOrc", appVersion].filter(Boolean).join(" ");
  const platform = window.openorc?.platform;
  const route = reporter.route();
  return [`App: ${platform ? `${app}, ${platform}` : app}`, ...(route ? [`Route: ${route}`] : [])];
}

let started = false;

/** start.tsx says all its imports ran. Before that, an uncaught error is one that stopped them, and nothing else would show it. */
export function markAppStarted(): void {
  started = true;
}

/**
 * Hears what escapes React: errors thrown in handlers, timers and modules, and promises rejected with no one waiting.
 * It shows nothing, except when an error stops the app's modules loading, which would leave the window empty.
 */
export function installErrorReporting(target: Window = window): () => void {
  const onError = (event: ErrorEvent) => {
    // Chromium's word that resize observers' work spilled into the next frame; nothing failed.
    if (/^ResizeObserver loop/.test(event.message ?? "")) return;
    const error: unknown = event.error ?? event.message;
    reportRendererError({ kind: started ? "window" : "startup", where: started ? "window" : "startup", error });
    if (!started) showCrashNotice(target.document.getElementById("root"), "OpenOrc could not start", error);
  };
  const onRejection = (event: PromiseRejectionEvent) => reportRendererError({ kind: "rejection", where: "promise", error: event.reason });
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}

/**
 * Starts the window: hears its errors, then loads the app through `load`, an import() of it. A bundle runs every module
 * a file imports before the file's own code, so the app is not imported statically, or its modules would run before
 * anything listened. One that fails while loading rejects the import, and the window says so instead of staying empty.
 */
export function startApp(load: () => Promise<unknown>, target: Window = window): Promise<void> {
  installErrorReporting(target);
  // Copy details names the version, which main knows. Asking must not stop the app starting, and without an answer, as
  // in the design preview, the version goes unnamed.
  try {
    void target.openorc?.updates?.version?.().then(
      (running) => {
        appVersion = running;
      },
      () => undefined,
    );
  } catch {
    // Unnamed, as above.
  }
  return load().then(
    () => undefined,
    (error: unknown) => {
      reportRendererError({ kind: "startup", where: "startup", error });
      showCrashNotice(target.document.getElementById("root"), "OpenOrc could not start", error);
    },
  );
}

/**
 * Writes the last-resort notice into the page as plain elements: it shows when React or the app's own modules could
 * not run, so it uses neither. The classes are Button's and TextButton's, under onboarding's empty header, which drags
 * the window and leaves the window's controls their room.
 */
export function showCrashNotice(container: HTMLElement | null, title: string, error: unknown): void {
  if (!container) return;
  const doc = container.ownerDocument;
  const element = (tag: string, className: string, text?: string) => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const header = element("header", "onboarding-chrome drag-region");
  const actions = element("div", "mt-4 flex flex-wrap items-center justify-center gap-3");
  const reload = element(
    "button",
    "inline-flex items-center justify-center rounded-full whitespace-nowrap select-none ink-pill hover-step focus-ring bg-accent text-accent-fg h-7 px-3 text-sm gap-1",
    "Reload window",
  );
  reload.addEventListener("click", () => window.location.reload());
  actions.append(reload);
  if (typeof window.openorc?.revealLog === "function") {
    const show = element("button", "transition-colors text-sm text-ink-3 hover:text-ink", "Show log");
    show.addEventListener("click", () => window.openorc?.revealLog?.());
    actions.append(show);
  }
  for (const button of actions.querySelectorAll("button")) button.type = "button";
  const body = element("div", "max-w-sm grid justify-items-center");
  body.append(element("div", "text-md text-ink", title), element("div", "mt-1 text-base text-ink-3 break-words", describeError(error).message), actions);
  const main = element("main", "flex-1 grid place-items-center text-center px-6 py-12");
  main.append(body);
  const notice = element("div", "onboarding-root");
  notice.setAttribute("role", "alert");
  notice.append(header, main);
  container.replaceChildren(notice);
}
