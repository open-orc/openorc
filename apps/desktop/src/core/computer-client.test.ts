import { expect, it, vi } from "vitest";
import { ComputerClient } from "./computer-client";

it("sends a call to main and resolves with the reply that carries its id", async () => {
  const sent: { id: number }[] = [];
  const client = new ComputerClient((message) => sent.push(message as { id: number }));
  const first = client.run("thread:a", { tool: "snapshot", args: { app: "Notes" } });
  const second = client.run("thread:a", { tool: "click", args: {} });
  expect(sent[0]).toEqual({ type: "computer.call", id: sent[0]!.id, surface: "thread:a", call: { tool: "snapshot", args: { app: "Notes" } } });
  expect(client.receive({ type: "browser.result", id: sent[0]!.id })).toBe(false);
  expect(client.receive({ type: "computer.result", id: sent[1]!.id, reply: { ok: true, data: 2 } })).toBe(true);
  expect(client.receive({ type: "computer.result", id: sent[0]!.id, reply: { ok: false, error: { code: "STALE_REF", message: "gone" } } })).toBe(true);
  expect(await second).toEqual({ ok: true, data: 2 });
  expect(await first).toEqual({ ok: false, error: { code: "STALE_REF", message: "gone" } });
});

it("answers with a failure when main cannot be reached or stays silent", async () => {
  vi.useFakeTimers();
  try {
    const unreachable = new ComputerClient(() => {
      throw new Error("closed");
    });
    expect(await unreachable.run("app", { tool: "status", args: {} })).toEqual({ ok: false, error: { code: "ENGINE", message: "The computer is unavailable." } });
    const silent = new ComputerClient(() => undefined).run("app", { tool: "status", args: {} });
    await vi.advanceTimersByTimeAsync(100_000);
    expect(await silent).toEqual({ ok: false, error: { code: "ENGINE", message: "The computer did not answer in time." } });
  } finally {
    vi.useRealTimers();
  }
});
