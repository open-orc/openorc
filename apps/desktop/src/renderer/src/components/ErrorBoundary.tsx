import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertCircle, RotateCcw } from "./icons";
import { Button, Empty, TextButton } from "./ui";
import { describeError, failureContext, reportRendererError } from "../lib/renderer-errors";
import { useCopy, type CopyState } from "../lib/use-copy";
import "../styles/onboarding.css";

/** What a fallback is handed: the error's own words, the text Copy details copies, and a way to draw the part again. */
export interface Failure {
  message: string;
  details: string;
  retry: () => void;
}

interface ErrorBoundaryProps {
  /** Names the part in the log, as "thread" or "settings:data". */
  where: string;
  /** Said in the part's place, as "Could not show this panel". With neither this nor `fallback`, the part leaves nothing. */
  title?: string;
  fallback?: (failure: Failure) => ReactNode;
  /** Values the part is drawn for, such as its thread's id. A failed part tries again when one changes. */
  resetKeys?: readonly unknown[];
  /** Runs once the failure is reported, as for a dialog to close: one that stayed open in its store would come back later. */
  onError?: () => void;
  children?: ReactNode;
}

interface ErrorBoundaryState {
  failed: boolean;
  error: unknown;
  componentStack?: string;
}

const changed = (before: readonly unknown[] = [], after: readonly unknown[] = []) => before.length !== after.length || before.some((key, index) => !Object.is(key, after[index]));

/**
 * The text Copy details puts on the clipboard: where it failed, in which version and on which screen, the error with
 * its stack, and the components above it.
 */
export function failureDetails(where: string, error: unknown, componentStack?: string | null): string {
  const { message, stack } = describeError(error);
  const head = stack?.includes(message) ? stack : [message, stack].filter(Boolean).join("\n");
  return [`Where: ${where}`, ...failureContext(), head, componentStack ? `Component stack:${componentStack}` : null].filter(Boolean).join("\n");
}

/**
 * Keeps a failure to the part of the app that failed. Without one, React takes the whole window down with any error
 * thrown while drawing, and leaves it empty. The error goes to the renderer log, and the part says what failed in its
 * own words, with Try again, until the values it is drawn for change.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false, error: null };

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { failed: true, error, componentStack: undefined };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? undefined });
    reportRendererError({ kind: "caught", where: this.props.where, error, componentStack: info.componentStack });
    this.props.onError?.();
  }

  override componentDidUpdate(previous: ErrorBoundaryProps, before: ErrorBoundaryState) {
    // Only a fallback already on screen resets: the update that failed may be the one that changed the keys.
    if (this.state.failed && before.failed && changed(previous.resetKeys, this.props.resetKeys)) this.retry();
  }

  retry = () => this.setState({ failed: false, error: null, componentStack: undefined });

  override render() {
    if (!this.state.failed) return this.props.children;
    const { where, title, fallback } = this.props;
    const failure: Failure = { message: describeError(this.state.error).message, details: failureDetails(where, this.state.error, this.state.componentStack), retry: this.retry };
    if (fallback) return fallback(failure);
    return title ? <FailureNotice title={title} failure={failure} /> : null;
  }
}

const copyLabels: Record<CopyState, string> = { idle: "Copy details", copied: "Copied", error: "Could not copy" };

/** Try again, or the control that takes its place, then what a bug report needs. Show log only where main can show it. */
function FailureActions({ details, retry, primary }: { details: string; retry?: () => void; primary?: ReactNode }) {
  const [copied, copy] = useCopy(details);
  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
      {primary ?? (
        <Button size="sm" onClick={retry}>
          <RotateCcw size={12} /> Try again
        </Button>
      )}
      <TextButton tone="muted" className="text-sm" onClick={copy}>
        {copyLabels[copied]}
      </TextButton>
      {typeof window.openorc?.revealLog === "function" ? (
        <TextButton tone="muted" className="text-sm" onClick={() => window.openorc?.revealLog?.()}>
          Show log
        </TextButton>
      ) : null}
    </div>
  );
}

/**
 * A part of the app whose code could not be fetched, as after a damaged install or a development server's restart.
 * React.lazy keeps that failure and throws it again on every draw, so only reloading the window fetches it again.
 */
const failedImport = (message: string) => /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(message);

/** A part of the app that could not be shown: what failed in its own words, never an empty state, and a retry. */
export function FailureNotice({ title, failure }: { title: string; failure: Failure }) {
  const reload = failedImport(failure.message) ? (
    <Button size="sm" onClick={() => window.location.reload()}>
      <RotateCcw size={12} /> Reload window
    </Button>
  ) : undefined;
  return (
    <Empty title={title} icon={<AlertCircle size={20} />} action={<FailureActions details={failure.details} retry={failure.retry} primary={reload} />}>
      <span className="break-words">{failure.message}</span>
    </Empty>
  );
}

/**
 * The whole window failed. Drawn without the app's providers, which may be what failed: a header that drags the
 * window and leaves the window's controls their room, the error, and a reload.
 */
export function RootFailure({ failure }: { failure: Pick<Failure, "message" | "details"> }) {
  const reload = (
    <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
      Reload window
    </Button>
  );
  return (
    <div className="onboarding-root" role="alert">
      <header className="onboarding-chrome drag-region" />
      <main className="flex-1 min-h-0">
        <Empty title="OpenOrc ran into a problem" icon={<AlertCircle size={20} />} action={<FailureActions details={failure.details} primary={reload} />}>
          <span className="break-words">{failure.message}</span>
        </Empty>
      </main>
    </div>
  );
}
