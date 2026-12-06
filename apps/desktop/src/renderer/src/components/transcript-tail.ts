import { useEffect, useMemo, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "../lib/motion";

/** Shows the newest turn, and remembers where so the scroll event this causes is not taken for the reader leaving. */
function scrollToTail(el: HTMLElement, lastScrollTop: RefObject<number>) {
  el.scrollTop = el.scrollHeight;
  lastScrollTop.current = el.scrollTop;
}

/** How quickly a glide closes on the tail: each frame takes this share of what is left per millisecond, so it eases out. */
const GLIDE_MS = 45;

/**
 * Follows the newest turn. Growth while the reader is there, a message just sent or a reply coming in, glides the view
 * down to it, easing out, so the conversation moves as one motion instead of in jumps. Opening a conversation, a tail
 * further than a screen away, or reduced motion jumps instead. Each step remembers where it left the view, so its own
 * scrolling is never taken for the reader leaving; reading up stops it.
 *
 * The browser moves the view too: when something above it changes size, such as a turn folding its work as it ends, it
 * keeps what is in view in place. Seen between two steps, that move would read as the reader leaving. So a glide takes
 * the view where layout left it each time content changes, and while it runs the view is the glide's alone.
 */
export function useTail(parentRef: RefObject<HTMLElement | null>, pinned: RefObject<boolean>, lastScrollTop: RefObject<number>) {
  const frame = useRef(0);
  const tail = useMemo(() => {
    const settle = (el: HTMLElement | null) => {
      frame.current = 0;
      el?.style.removeProperty("overflow-anchor");
    };
    const stop = () => {
      cancelAnimationFrame(frame.current);
      settle(parentRef.current);
    };
    const jump = () => {
      stop();
      if (parentRef.current) scrollToTail(parentRef.current, lastScrollTop);
    };
    const glide = () => {
      const el = parentRef.current;
      if (!el) return;
      lastScrollTop.current = el.scrollTop;
      if (frame.current) return;
      if (prefersReducedMotion() || el.scrollHeight - el.clientHeight - el.scrollTop > el.clientHeight) return jump();
      el.style.overflowAnchor = "none";
      let last = performance.now();
      const step = (now: number) => {
        const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
        if (!pinned.current || gap <= 0.5) {
          settle(el);
          if (pinned.current) scrollToTail(el, lastScrollTop);
          return;
        }
        el.scrollTop += Math.max(gap * (1 - Math.exp(-(now - last) / GLIDE_MS)), Math.min(gap, 1));
        lastScrollTop.current = el.scrollTop;
        last = now;
        frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    };
    return { glide, jump, stop };
  }, [parentRef, pinned, lastScrollTop]);
  useEffect(() => tail.stop, [tail]);
  return tail;
}
