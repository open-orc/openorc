// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { PhoneSpaces } from "../spaces/use-spaces";
import { useHomeKey } from "./home-key";

const ready = (userId: string, space: string) => ({ state: "ready", userId, current: { id: space } }) as PhoneSpaces;

it("keeps Home when its account is first learned, and starts it over on another account, space or Mac", () => {
  const { result, rerender } = renderHook(({ mac, account }: { mac: string; account: PhoneSpaces }) => useHomeKey(mac, account), {
    initialProps: { mac: "mac", account: { state: "none" } as PhoneSpaces },
  });
  const opened = result.current;
  rerender({ mac: "mac", account: ready("me", "personal") });
  expect(result.current).toBe(opened);
  // A read that stops for a moment is not another account.
  rerender({ mac: "mac", account: { state: "none" } });
  rerender({ mac: "mac", account: ready("me", "personal") });
  expect(result.current).toBe(opened);
  rerender({ mac: "mac", account: ready("me", "team") });
  const team = result.current;
  expect(team).not.toBe(opened);
  rerender({ mac: "mac", account: { state: "signed-out" } });
  expect(result.current).not.toBe(team);
  rerender({ mac: "other", account: { state: "signed-out" } });
  expect(result.current.startsWith("other/")).toBe(true);
});
