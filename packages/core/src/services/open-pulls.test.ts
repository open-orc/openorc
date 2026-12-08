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

test("with no gh there are none to tell, and GitHub is not asked", async () => {
  const unasked = vi.fn(async () => [told, null]);
  expect(await new OpenPulls({ openPulls: unasked }, system(false)).read("", projects)).toEqual([]);
  expect(unasked).not.toHaveBeenCalled();
});

test("a read GitHub did not answer fails with why for everyone waiting on it, and is not kept", async () => {
  const openPulls = vi.fn(async (): Promise<(typeof told | null)[]> => Promise.reject(new Error("Sign in to GitHub first: run gh auth login in a terminal.")));
  const open = new OpenPulls({ openPulls }, system(true));
  const asks = await Promise.allSettled([open.read("", projects), open.read("", projects)]);
  expect(asks.map((ask) => ask.status === "rejected" && (ask.reason as Error).message)).toEqual(Array(2).fill("Sign in to GitHub first: run gh auth login in a terminal."));
  expect(openPulls).toHaveBeenCalledOnce();

  openPulls.mockResolvedValueOnce([told, null]);
  expect(await open.read("", projects)).toEqual([{ projectId: "a", ...told }]);
});
