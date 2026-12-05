import type { HostedThreads } from "../index.js";
import { resolvedBefore, type RpcRequest, type ThreadSummary } from "@openorc/protocol";
import { describe, expect, it, vi } from "vitest";
import { listRows } from "../translate.js";
import { PlaceRouter } from "./place-router.js";

const now = Date.now();
const lastWeek = now - 7 * 24 * 60 * 60 * 1000;

/** A cloud row, by the fields the lists read; it is a root at work today unless it says otherwise. */
const row = (id: string, fields: Partial<ThreadSummary> = {}) =>
  ({ id, projectId: "mac-site", parentThreadId: null, archivedAt: null, pinnedAt: null, snoozedUntil: null, lastActivityAt: now, activity: "idle", unread: false, ...fields }) as ThreadSummary;

/** What this Mac's core answers: its own count, and the project, which resolves quiet threads unless told otherwise. */
const mac = { ids: ["here-a", "here-b"], aged: [], staying: 1 };
const ask = { type: "rpc" as const, id: 7, method: "threads.resolveAllPreview", params: { projectId: "mac-site" } };

function router(rows: ThreadSummary[], { active = true, autoResolve = true, refuses = false } = {}) {
  const next = vi.fn(async (request: RpcRequest) => {
    if (request.method === "projects.get") return { type: "rpc.result" as const, id: request.id, result: { id: "mac-site", settings: { autoResolve } } };
    if (refuses) return { type: "rpc.error" as const, id: request.id, message: "That project is no longer on this Mac." };
    return { type: "rpc.result" as const, id: request.id, result: mac };
  });
  const place = {
    brain: "hosted",
    active,
    holds: () => false,
    project: () => null,
    call: vi.fn(),
    listed: (_method: string, params: never) => ({ reach: "live", heardAt: now, rows: listRows(rows, params) }),
  };
  return { next, placed: new PlaceRouter({ place: () => place as unknown as HostedThreads, next }) };
}

describe("counting a project's threads to resolve while signed in to OpenOrc Cloud", () => {
  it("adds the cloud threads the project's group lists beside this Mac's, which stay as they are", async () => {
    const { placed } = router([
      row("cloud-today"),
      row("cloud-asking-since-last-week", { lastActivityAt: lastWeek, activity: "waiting" }),
      row("cloud-quiet-since-last-week", { lastActivityAt: lastWeek }),
      row("cloud-pinned", { pinnedAt: 1 }),
      row("cloud-snoozed", { snoozedUntil: now + 60_000 }),
      row("cloud-resolved", { archivedAt: 1 }),
      row("cloud-under-a-root", { parentThreadId: "cloud-today" }),
      row("cloud-of-another-project", { projectId: "mac-other" }),
    ]);
    expect(await placed.handle(ask)).toEqual({ type: "rpc.result", id: 7, result: { ...mac, cloud: 2 } });
  });

  it("counts the old quiet ones too in a project that keeps its quiet threads in its rows", async () => {
    const { placed } = router([row("cloud-today"), row("cloud-quiet-since-last-week", { lastActivityAt: resolvedBefore(now) - 1 })], { autoResolve: false });
    expect(await placed.handle(ask)).toEqual({ type: "rpc.result", id: 7, result: { ...mac, cloud: 2 } });
  });

  it("leaves this Mac's answer as it is, and reads no project, with no cloud thread in the group", async () => {
    for (const [rows, active] of [
      [[row("cloud-pinned", { pinnedAt: 1 }), row("cloud-of-another-project", { projectId: "mac-other" })], true],
      [[row("cloud-today")], false],
    ] as const) {
      const { next, placed } = router([...rows], { active });
      expect(await placed.handle(ask)).toEqual({ type: "rpc.result", id: 7, result: mac });
      expect(next).toHaveBeenCalledExactlyOnceWith(ask);
    }
  });

  it("passes on this Mac's refusal", async () => {
    const { placed } = router([row("cloud-today")], { refuses: true });
    expect(await placed.handle(ask)).toEqual({ type: "rpc.error", id: 7, message: "That project is no longer on this Mac." });
  });
});
