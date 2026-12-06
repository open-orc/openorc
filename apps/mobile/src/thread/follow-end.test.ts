// @vitest-environment jsdom
import type { LegendListRef } from "@legendapp/list/react-native";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useFollowEnd, type ScrollPosition } from "./follow-end";

afterEach(cleanup);

/** A screen 600 tall over 2000 of content, scrolled so its foot is `fromEnd` above the content's. */
const at = (fromEnd: number): ScrollPosition => ({ contentOffset: { y: 1400 - fromEnd }, layoutMeasurement: { height: 600 }, contentSize: { height: 2000 } });

function follow() {
  const onFollow = vi.fn();
  const scrollToEnd = vi.fn();
  const listRef = { current: { scrollToEnd } as unknown as LegendListRef };
  const hook = renderHook(({ followKey }) => useFollowEnd(listRef, followKey, onFollow), { initialProps: { followKey: 0 } });
  return { onFollow, scrollToEnd, send: () => hook.rerender({ followKey: 1 }), list: () => hook.result.current };
}

it("keeps following through moves the reader did not make, such as the glide after a send", () => {
  const { onFollow, scrollToEnd, send, list } = follow();
  send();
  expect(onFollow).toHaveBeenLastCalledWith(true);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
  // The glide's own frames, and rows measuring under it, report places short of the end.
  expect(list().scrolled(at(300))).toBe(false);
  expect(list().scrolled(at(120))).toBe(false);
  expect(onFollow).not.toHaveBeenCalledWith(false);
});

it("lets go when the reader drags away from the end, and follows again once the end is reached", () => {
  const { onFollow, list } = follow();
  list().grabbed();
  list().scrolled(at(300));
  expect(onFollow).toHaveBeenLastCalledWith(false);
  list().released({ ...at(300), velocity: { y: 0 } });
  // Layout moves after the reader stops leave their position alone.
  onFollow.mockClear();
  list().scrolled(at(200));
  expect(onFollow).not.toHaveBeenCalled();
  expect(list().scrolled(at(10))).toBe(true);
  expect(onFollow).toHaveBeenLastCalledWith(true);
});

it("counts the room kept clear for the composer as past the end", () => {
  const { list } = follow();
  const lifted = { ...at(0), contentOffset: { y: 1500 }, contentInset: { bottom: 100 } };
  expect(list().scrolled(lifted)).toBe(true);
  expect(list().scrolled({ ...lifted, contentOffset: { y: 1400 } })).toBe(false);
});

it("takes a send as the reader's return to the end, even mid drag", () => {
  const { onFollow, send, list } = follow();
  list().grabbed();
  list().scrolled(at(400));
  send();
  onFollow.mockClear();
  list().scrolled(at(250));
  expect(onFollow).not.toHaveBeenCalled();
});

it("suspends automatic following through content growth between lift and coast", () => {
  const { onFollow, list } = follow();
  list().grabbed();
  expect(onFollow).toHaveBeenLastCalledWith(false);
  list().scrolled(at(20));
  list().released({ ...at(20), velocity: { y: -1 } });
  expect(onFollow).toHaveBeenLastCalledWith(false);
  // A row grows before the first coast event outside the 24pt threshold.
  list().scrolled({ ...at(20), contentSize: { height: 2002 } });
  expect(onFollow).not.toHaveBeenCalledWith(true);
  list().scrolled(at(115));
  expect(onFollow).toHaveBeenLastCalledWith(false);
  list().released(at(115));
  onFollow.mockClear();
  list().scrolled(at(140));
  expect(onFollow).not.toHaveBeenCalled();
});

it("resumes following when the reader settles within reach of the end", () => {
  const { onFollow, list } = follow();
  list().grabbed();
  list().scrolled(at(20));
  list().released({ ...at(20), velocity: { y: 0 } });
  expect(onFollow).toHaveBeenLastCalledWith(true);
});
