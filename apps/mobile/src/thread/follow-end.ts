import type { LegendListRef } from "@legendapp/list/react-native";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useReducedMotion } from "react-native-reanimated";

/** What a scroll event says about where the reader is. */
export type ScrollPosition = { contentOffset: { y: number }; layoutMeasurement: { height: number }; contentSize: { height: number }; contentInset?: { bottom?: number }; velocity?: { y: number } };

/** How near the end still counts as reading the newest message. */
const AT_END = 24;

function atEnd({ contentOffset, layoutMeasurement, contentSize, contentInset }: ScrollPosition) {
  return contentOffset.y + layoutMeasurement.height - (contentInset?.bottom ?? 0) >= contentSize.height - AT_END;
}

/**
 * How far from the end, in screens, the list keeps the end while the reader follows. LegendList's own tenth of a screen
 * lets a code block or table that lands at once, taller than that with the keyboard up, leave the reader behind.
 */
export const FOLLOW_REACH = 10;

/**
 * Whether the reader follows the newest message, which new content then keeps in view. Only the reader lets go of the
 * end. Layout moves the list too (rows measuring, the keyboard, a page above, the glide after a send), and those moves
 * must not stop it following; reaching the end by any route resumes it. A new `followKey`, the person sending, returns
 * the view to the end.
 */
export function useFollowEnd(listRef: RefObject<LegendListRef | null>, followKey: number, onFollow: (following: boolean) => void) {
  const readerScrolling = useRef(false);
  const still = useReducedMotion();
  const sent = useRef(followKey);
  useEffect(() => {
    if (sent.current === followKey) return;
    sent.current = followKey;
    readerScrolling.current = false;
    onFollow(true);
    void listRef.current?.scrollToEnd({ animated: !still });
  }, [followKey, onFollow, listRef, still]);
  return useMemo(
    () => ({
      /** A scroll event. True when it left the view at the end. */
      scrolled(position: ScrollPosition): boolean {
        const nearEnd = atEnd(position);
        if (nearEnd && !readerScrolling.current) onFollow(true);
        return nearEnd;
      },
      /** The reader took hold of the list. */
      grabbed() {
        readerScrolling.current = true;
        onFollow(false);
      },
      /** A flick still belongs to the reader until momentum ends, when velocity is absent or zero. */
      released(position: ScrollPosition) {
        if (!readerScrolling.current || position.velocity?.y) return;
        readerScrolling.current = false;
        onFollow(atEnd(position));
      },
    }),
    [onFollow],
  );
}
