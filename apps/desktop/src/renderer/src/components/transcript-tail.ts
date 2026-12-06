import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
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

/**
 * Hands the view to the reader and takes it back. Scrolling, wheeling, dragging or paging up lets go of the newest
 * turn; arriving at the bottom again takes hold. `moved` hears each scroll once that is settled.
 */
export function useReaderHold(parentRef: RefObject<HTMLElement | null>, pinned: RefObject<boolean>, lastScrollTop: RefObject<number>, moved?: (el: HTMLElement) => void) {
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const atBottom = () => el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
    const onScroll = () => {
      const top = el.scrollTop;
      // The browser also moves up to stay in range when the view grows or the content shrinks, such as the
      // composer emptying after a send. That leaves the view at the bottom, so only rising above it lets go.
      if (top < lastScrollTop.current && !atBottom()) pinned.current = false;
      else if (top > lastScrollTop.current && atBottom()) pinned.current = true;
      lastScrollTop.current = top;
      moved?.(el);
    };
    // Input arrives before scroll events. Release the tail before a render or
    // ResizeObserver can undo the first few pixels of an upward gesture.
    const readUp = () => {
      if (el.scrollTop > 0) pinned.current = false;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) readUp();
      else if (event.deltaY > 0 && atBottom()) pinned.current = true;
    };
    let touchY: number | undefined;
    const onTouchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY;
    };
    const onTouchMove = (event: TouchEvent) => {
      const nextY = event.touches[0]?.clientY;
      if (nextY !== undefined && touchY !== undefined && nextY > touchY) readUp();
      touchY = nextY;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === " " && event.target instanceof Element && event.target.closest('button, [role="button"], summary')) return;
      if (["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey)) readUp();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    return () => {
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("keydown", onKeyDown);
    };
  }, [parentRef, pinned, lastScrollTop, moved]);
}

/**
 * The whole of a plain scroller's following, for a conversation with no older turns to load. It opens at its newest
 * content and stays there however that grows, such as a reply landing a bubble at a time after its turn has ended,
 * until the reader reads up. Returns the way back to the newest content, for a message the reader sends.
 */
export function useFollowTail(parentRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>) {
  const pinned = useRef(true);
  const lastScrollTop = useRef(0);
  const tail = useTail(parentRef, pinned, lastScrollTop);
  useReaderHold(parentRef, pinned, lastScrollTop);
  useLayoutEffect(() => {
    const el = parentRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    // Until the conversation has drawn, growth is it opening, which jumps.
    let drawn = false;
    const observer = new ResizeObserver(() => {
      if (pinned.current) (drawn ? tail.glide : tail.jump)();
      drawn ||= content.offsetHeight > 0;
    });
    observer.observe(el);
    observer.observe(content);
    return () => observer.disconnect();
  }, [parentRef, contentRef, tail]);
  return useCallback(() => {
    pinned.current = true;
    tail.glide();
  }, [tail]);
}
