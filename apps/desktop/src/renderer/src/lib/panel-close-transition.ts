import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { PANE_MS, prefersReducedMotion } from "./motion";

// Electron supports scoped view transitions. TypeScript 5.9 only declares the document version.
type PanelPane = HTMLDivElement & { startViewTransition?: Document["startViewTransition"] };

export interface PanelCloseIntent {
  ownsPanel: () => boolean;
  shouldRestoreFocus: () => boolean;
}

/** Only the close that owned focus may hand it on. A visit elsewhere cancels that handoff even if focus later falls to body. */
function useTabCloseFocus() {
  const pending = useRef<{ controls: Element } | null>(null);
  useLayoutEffect(() => {
    const cancel = () => {
      pending.current = null;
    };
    const onFocus = ({ target }: FocusEvent) => {
      if (target instanceof Node && target !== document.body && !pending.current?.controls.contains(target)) cancel();
    };
    document.addEventListener("focusin", onFocus, true);
    // Native preview content can take keyboard focus outside the renderer document.
    window.addEventListener("blur", cancel);
    return () => {
      document.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("blur", cancel);
    };
  }, []);

  return (pane: Element | null, id: string) => {
    const focused = document.activeElement;
    const faceId = `panel-tab-${id}`;
    const controls = document.getElementById(faceId)?.closest(".panel-tabs [data-tab]");
    if (!controls || !pane?.contains(focused)) return () => false;
    const page = focused?.closest('[role="tabpanel"]');
    if (!controls.contains(focused) && page?.getAttribute("aria-labelledby") !== faceId) return () => false;
    const request = { controls };
    pending.current = request;
    return () => pending.current === request;
  };
}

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
  const focusForClose = useTabCloseFocus();
  const pending = useRef(new Set<string>());
  const transition = useRef<ViewTransition | null>(null);
  const openPanel = useRef<{ scope: string } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    // A reopen starts a new owner even when React reuses the pane's DOM node.
    openPanel.current = { scope };
    transition.current?.skipTransition();
    transition.current = null;
    return () => {
      openPanel.current = null;
    };
  }, [open, scope]);

  const closeWithStill = async (id: string, last: boolean, close: (id: string, intent: PanelCloseIntent) => void) => {
    if (pending.current.has(id)) return;
    const source = pane.current;
    const owner = openPanel.current;
    const ownsPanel = () => owner?.scope === scope && openPanel.current === owner;
    const intent = { ownsPanel, shouldRestoreFocus: focusForClose(source, id) };
    const start = source?.startViewTransition?.bind(source);
    if (!last || !ownsPanel() || !source || !start || prefersReducedMotion()) return close(id, intent);
    pending.current.add(id);
    const finish = () => {
      pending.current.delete(id);
      close(id, intent);
    };
    const viewport = source.querySelector(".panel-viewport:empty");
    const frame = viewport ? await boundedPreviewFrame(id) : null;
    if (!ownsPanel()) return finish();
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
