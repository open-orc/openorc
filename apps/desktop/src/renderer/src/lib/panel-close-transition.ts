import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { PANE_MS, prefersReducedMotion } from "./motion";

// Electron supports scoped view transitions. TypeScript 5.9 only declares the document version.
type PanelPane = HTMLDivElement & { startViewTransition?: Document["startViewTransition"] };

/** A native preview sits above the renderer, so include its last frame in the compositor's snapshot of the pane. */
async function previewFrame(id: string): Promise<HTMLImageElement | null> {
  const src = await window.openorc.browser.capture(id);
  if (!src) return null;
  const image = new Image();
  image.className = "absolute inset-0 size-full object-cover object-top-left";
  image.alt = "";
  image.src = src;
  await image.decode();
  return image;
}

/** A hidden or unresponsive native view must still close if it can't supply a frame. */
async function boundedPreviewFrame(id: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PANE_MS);
  });
  try {
    return await Promise.race([previewFrame(id).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function usePanelCloseTransition(open: boolean, scope: string) {
  const pane = useRef<PanelPane>(null);
  const pending = useRef(new Set<string>());
  const transition = useRef<ViewTransition | null>(null);
  useLayoutEffect(() => {
    if (open) {
      transition.current?.skipTransition();
      transition.current = null;
    }
  }, [open, scope]);

  const closeWithStill = async (id: string, last: boolean, close: (ownsPanel: boolean) => void) => {
    if (pending.current.has(id)) return;
    const source = pane.current;
    const start = source?.startViewTransition?.bind(source);
    if (!last || !open || !source || !start || prefersReducedMotion()) return close(true);
    pending.current.add(id);
    const finish = () => {
      pending.current.delete(id);
      close(source === pane.current);
    };
    const viewport = source.querySelector(".panel-viewport:empty");
    const frame = viewport ? await boundedPreviewFrame(id) : null;
    if (source !== pane.current) return finish();
    if (frame) viewport?.append(frame);
    const still = start({
      types: ["close-panel"],
      update: () => {
        frame?.remove();
        flushSync(finish);
        // A second tab may have arrived while the snapshot was being taken.
        if (source.parentElement?.dataset.open !== "false") still.skipTransition();
      },
    });
    void still.ready.catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) reportError(error);
    });
    transition.current = still;
  };
  return { pane, closeWithStill };
}
