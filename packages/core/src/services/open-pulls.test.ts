import { afterEach, expect, test, vi } from "vitest";
import { OpenPulls } from "./open-pulls.js";

const system = (installed: boolean) => ({ info: async () => ({ gh: { installed } }) }) as ConstructorParameters<typeof OpenPulls>[1];
const projects = () => [
  { projectId: "a", at: "/app" },
  { projectId: "b", at: "/elsewhere" },
];
const told = { repository: "github.com/acme/app", total: 2, pulls: [] };

afterEach(() => vi.useRealTimers());

test("one read of GitHub answers everyone who asks for a short while", async () => {
  vi.useFakeTimers();
  const openPulls = vi.fn(async () => [told, null]);
  const open = new OpenPulls({ openPulls }, system(true));
  const [first, second] = await Promise.all([open.read("", projects), open.read("", projects)]);
  expect(first).toEqual([{ projectId: "a", ...told }]);
  expect(second).toBe(first);
  expect(openPulls).toHaveBeenCalledOnce();
  expect(openPulls).toHaveBeenCalledWith(["/app", "/elsewhere"]);
  vi.advanceTimersByTime(31_000);
  await open.read("", projects);
  expect(openPulls).toHaveBeenCalledTimes(2);
});

test("with no gh, or no answer from GitHub, there are none to tell", async () => {
  const openPulls = vi.fn(async () => Promise.reject(new Error("GitHub could not be reached.")));
  expect(await new OpenPulls({ openPulls }, system(true)).read("", projects)).toEqual([]);
  const unasked = vi.fn(async () => [told, null]);
  expect(await new OpenPulls({ openPulls: unasked }, system(false)).read("", projects)).toEqual([]);
  expect(unasked).not.toHaveBeenCalled();
});
