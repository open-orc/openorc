import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { installComputerBridge, NO_ENGINE } from "./computer-bridge";

const invalid = { ok: false, error: { code: "INVALID", message: "Invalid computer call." } };

it("passes the core's calls to the engine and refuses anything that is not one", async () => {
  const child = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  const engine = vi.fn(async () => ({ ok: true, data: { seen: true } }));
  installComputerBridge(child, engine);
  child.emit("message", { type: "computer.call", id: 1, surface: "thread:a", call: { tool: "click", args: { ref_id: "@s:e1" }, real: true } });
  child.emit("message", { type: "computer.call", id: 2, surface: "window:9", call: { tool: "click", args: {} } });
  child.emit("message", { type: "computer.call", id: 3, surface: "thread:a", call: { tool: "session-end", args: {} } });
  child.emit("message", { type: "computer.call", id: 4, surface: "app", call: { tool: "status", args: [] } });
  child.emit("message", { type: "browser.command", id: 5, surface: "thread:a", command: { action: "snapshot" } });
  await vi.waitFor(() => expect(child.postMessage).toHaveBeenCalledTimes(4));
  expect(engine).toHaveBeenCalledExactlyOnceWith("thread:a", { tool: "click", args: { ref_id: "@s:e1" }, real: true });
  expect(child.postMessage.mock.calls.map(([reply]) => reply)).toEqual(
    expect.arrayContaining([
      { type: "computer.result", id: 1, reply: { ok: true, data: { seen: true } } },
      { type: "computer.result", id: 2, reply: invalid },
      { type: "computer.result", id: 3, reply: invalid },
      { type: "computer.result", id: 4, reply: invalid },
    ]),
  );
});

it("says there is no engine where the app carries none, and reports an engine that throws", async () => {
  const child = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  installComputerBridge(child, null);
  child.emit("message", { type: "computer.call", id: 1, surface: "app", call: { tool: "status", args: {} } });
  expect(child.postMessage).toHaveBeenCalledWith({ type: "computer.result", id: 1, reply: NO_ENGINE });
  const broken = Object.assign(new EventEmitter(), { postMessage: vi.fn() });
  installComputerBridge(broken, async () => {
    throw new Error("gone");
  });
  broken.emit("message", { type: "computer.call", id: 7, surface: "task:b", call: { tool: "snapshot", args: { app: "Notes" } } });
  await vi.waitFor(() => expect(broken.postMessage).toHaveBeenCalledWith({ type: "computer.result", id: 7, reply: { ok: false, error: { code: "ENGINE", message: "gone" } } }));
});
