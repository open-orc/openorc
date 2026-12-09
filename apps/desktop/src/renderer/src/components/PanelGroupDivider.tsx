import { useEffect, useRef, useState, type RefObject } from "react";
import type { TabGroup } from "../lib/panel-tabs";
import { resizeThreadPair } from "./ThreadPaneDivider";

function keyboardDelta(key: string, shift: boolean): number {
  if (key === "Home") return -Infinity;
  if (key === "End") return Infinity;
  return (key === "ArrowDown" ? 1 : -1) * (shift ? 32 : 8);
}

interface Drag {
  y: number;
  above: HTMLElement;
  below: HTMLElement;
  heights: [number, number];
  sizes: [number, number];
  min: number;
}

/** The two groups as a drag starts on the seam between them, at `y`. */
function measure(stack: HTMLElement | null, above: TabGroup, below: TabGroup, y: number): Drag | null {
  const group = (id: string) => stack?.querySelector<HTMLElement>(`[data-panel-group="${CSS.escape(id)}"]`);
  const top = group(above.id);
  const bottom = group(below.id);
  if (!top || !bottom) return null;
  const heights: [number, number] = [top.getBoundingClientRect().height, bottom.getBoundingClientRect().height];
  return { y, above: top, below: bottom, heights, sizes: [above.size, below.size], min: parseFloat(getComputedStyle(top).minHeight) || 0 };
}

/** Both groups back at the heights they had before the drag. */
function restore(drag: Drag): void {
  drag.above.style.flexGrow = String(drag.sizes[0]);
  drag.below.style.flexGrow = String(drag.sizes[1]);
}

/** The seam between two groups of the panel's stack. Moving it trades height between those two only. */
export function PanelGroupDivider({ above, below, stack, onResize }: { above: TabGroup; below: TabGroup; stack: RefObject<HTMLElement | null>; onResize: (sizes: Record<string, number>) => void }) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef<Drag | null>(null);
  const apply = (delta: number, commit: boolean) => {
    const now = drag.current;
    if (!now) return;
    const total = now.sizes[0] + now.sizes[1];
    const [top, bottom] = resizeThreadPair(...now.heights, delta, now.min).map((height) => (height / (now.heights[0] + now.heights[1])) * total) as [number, number];
    now.above.style.flexGrow = String(top);
    now.below.style.flexGrow = String(bottom);
    if (commit) onResize({ [above.id]: top, [below.id]: bottom });
  };
  const cleanup = () => {
    drag.current = null;
    delete document.body.dataset.resizing;
    setDragging(false);
  };
  const cancel = () => {
    if (!drag.current) return;
    restore(drag.current);
    cleanup();
  };
  useEffect(
    () => () => {
      if (!drag.current) return;
      restore(drag.current);
      delete document.body.dataset.resizing;
    },
    [],
  );
  const even = () => {
    const half = (above.size + below.size) / 2;
    onResize({ [above.id]: half, [below.id]: half });
  };
  return (
    <div
      role="separator"
      aria-label="Resize split"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((above.size / (above.size + below.size)) * 100)}
      tabIndex={0}
      className="panel-group-divider"
      data-dragging={dragging}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        drag.current = measure(stack.current, above, below, event.clientY);
        if (!drag.current) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        document.body.dataset.resizing = "split";
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (drag.current) apply(event.clientY - drag.current.y, false);
      }}
      onPointerUp={(event) => {
        if (!drag.current) return;
        apply(event.clientY - drag.current.y, true);
        cleanup();
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={even}
      onKeyDown={(event) => {
        if (event.key === "Escape") return cancel();
        if (!["ArrowUp", "ArrowDown", "Home", "End", "Enter"].includes(event.key)) return;
        event.preventDefault();
        if (event.key === "Enter") return even();
        drag.current = measure(stack.current, above, below, 0);
        apply(keyboardDelta(event.key, event.shiftKey), true);
        cleanup();
      }}
      aria-description="Drag or use arrow keys to resize. Double-click or press Enter to reset."
    >
      <span className="resize-grip" aria-hidden="true" />
    </div>
  );
}
