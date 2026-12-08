// The app in the window. main.tsx loads it once the window hears errors, so a module here that fails while loading is
// reported and shown rather than leaving the window empty.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { ErrorBoundary, failureDetails, RootFailure } from "./components/ErrorBoundary";
import { StartupNotice } from "./components/StartupNotice";
import { TipLayer } from "./components/TipLayer";
import { core } from "./lib/rpc";
import { queryClient } from "./lib/client";
import { installAutorun } from "./lib/autorun";
import { installDiffRefresh } from "./lib/diff-refresh";
import { installEditHistory } from "./lib/edit-history";
import { sendLinksInPreviewToMain } from "./lib/layout";
import { installNotifications } from "./lib/notifications";
import { describeError, markAppStarted, reportRendererError, setReportedRoute, showCrashNotice } from "./lib/renderer-errors";
import { specFromRoute, useRouter } from "./lib/router";
import { installWindowState } from "./lib/window";
import "./lib/theme";
import "./lib/app-font";
import "./lib/text-size";
import "./lib/code-font";

import "./app.css";

markAppStarted();
const container = document.getElementById("root") as HTMLElement;

// A failure here, before React draws anything, would leave the window empty: the notice says what it was instead.
try {
  installAutorun();
  installDiffRefresh();
  installEditHistory();
  sendLinksInPreviewToMain();
  installNotifications();
  installWindowState();
  core.connect();
  setReportedRoute(specFromRoute(useRouter.getState().route));
  useRouter.subscribe((state) => setReportedRoute(specFromRoute(state.route)));

  let fellBack = false;
  const root = createRoot(container, {
    // React has taken the whole tree down, so the fallback is drawn on its own, once. Should it fail too, plain
    // elements say so.
    onUncaughtError(error, info) {
      reportRendererError({ kind: "uncaught", where: "root", error, componentStack: info.componentStack });
      if (fellBack) return showCrashNotice(container, "OpenOrc ran into a problem", error);
      fellBack = true;
      root.render(<RootFailure failure={{ message: describeError(error).message, details: failureDetails("root", error, info.componentStack) }} />);
    },
    onRecoverableError(error, info) {
      reportRendererError({ kind: "recoverable", where: "root", error, componentStack: info.componentStack });
    },
  });
  root.render(
    <StrictMode>
      <ErrorBoundary where="root" fallback={(failure) => <RootFailure failure={failure} />}>
        <QueryClientProvider client={queryClient}>
          <App />
          <TipLayer />
          <StartupNotice />
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
} catch (error) {
  reportRendererError({ kind: "startup", where: "startup", error });
  showCrashNotice(container, "OpenOrc could not start", error);
}
