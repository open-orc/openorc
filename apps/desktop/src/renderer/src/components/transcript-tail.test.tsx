// @vitest-environment jsdom
import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useFollowTail } from "./transcript-tail";

let resize = () => {};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(notify: () => void) {
        resize = notify;
      }
      observe() {}
      disconnect() {}
    },
  );
  // Reduced motion, so following lands at once instead of over frames.
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A scroller 200 tall whose content is as tall as `grow` last made it. */
function chat() {
  const scroller = document.createElement("div");
  const content = document.createElement("div");
  scroller.append(content);
  let height = 0;
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", {
    get: () => top,
    set: (value: number) => {
      top = Math.max(0, Math.min(value, height - 200));
    },
  });
  Object.defineProperty(scroller, "clientHeight", { get: () => 200 });
  Object.defineProperty(scroller, "scrollHeight", { get: () => height });
  Object.defineProperty(content, "offsetHeight", { get: () => height });
  const hook = renderHook(() => useFollowTail({ current: scroller }, { current: content }));
  return {
    scroller,
    toNewest: () => hook.result.current(),
    grow(to: number) {
      height = to;
      resize();
    },
  };
}

it("keeps the newest content in view however it grows, with no new message to say so", () => {
  const { scroller, grow } = chat();
  grow(500);
  expect(scroller.scrollTop).toBe(300);
  // A reply's next bubble lands after its turn has ended: the same messages, only taller.
  grow(640);
  expect(scroller.scrollTop).toBe(440);
});

const readUp = [
  { name: "wheel", move: (el: HTMLElement) => fireEvent.wheel(el, { deltaY: -40 }) },
  ...["ArrowUp", "PageUp", "Home", " "].map((key) => ({
    name: key === " " ? "Shift+Space" : key,
    move: (el: HTMLElement) => fireEvent.keyDown(el, { key, shiftKey: key === " " }),
  })),
  {
    name: "touch",
    move(el: HTMLElement) {
      fireEvent.touchStart(el, { touches: [{ clientY: 100 }] });
      fireEvent.touchMove(el, { touches: [{ clientY: 140 }] });
    },
  },
];

it.each(readUp)("leaves the reader where $name took them until they send", ({ move }) => {
  const { scroller, grow, toNewest } = chat();
  grow(500);
  move(scroller);
  scroller.scrollTop = 120;
  grow(640);
  expect(scroller.scrollTop).toBe(120);
  toNewest();
  expect(scroller.scrollTop).toBe(440);
  grow(700);
  expect(scroller.scrollTop).toBe(500);
});

it.each(readUp)("keeps following after $name when the chat fits", ({ move }) => {
  const { scroller, grow } = chat();
  grow(150);
  move(scroller);
  grow(500);
  expect(scroller.scrollTop).toBe(300);
});

it("keeps following when Shift+Space opens a disclosure", () => {
  const { scroller, grow } = chat();
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  details.append(summary);
  scroller.append(details);
  grow(500);
  fireEvent.keyDown(summary, { key: " ", shiftKey: true });
  grow(640);
  expect(scroller.scrollTop).toBe(440);
});
