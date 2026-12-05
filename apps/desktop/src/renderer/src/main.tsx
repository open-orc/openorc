import { startApp } from "./lib/renderer-errors";

// The window's first code. It imports only the reporter, which imports nothing of the app's: the app comes in through
// start.tsx once the window hears errors, so even a module that fails while loading is reported and shown.
void startApp(() => import("./start"));
