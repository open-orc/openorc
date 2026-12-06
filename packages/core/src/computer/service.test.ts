import { Db } from "@openorc/db";
import type { ComputerEngine } from "@openorc/protocol";
import { expect, it, vi } from "vitest";
import { appActionPolicy } from "../services/app-actions.js";
import { COMPUTER_OFF, ComputerService } from "./service.js";

const engine: ComputerEngine = async (_surface, call) => {
  if (call.tool === "status") return { ok: true, data: { permissions: { accessibility: { state: "granted" }, screen_recording: { state: "denied" }, automation: { state: "unknown" } } } };
  if (call.tool === "list-windows") return { ok: true, data: [] };
  return { ok: true, data: { apps: [] } };
};

it("is off until someone turns it on, and refuses a working agent's next call once turned off", async () => {
  const invalidate = vi.fn();
  const computer = new ComputerService({ db: Db.memory(), engine, invalidate });
  expect(computer.available()).toBe(false);
  expect(() => computer.run("thread:a", { action: "apps" })).toThrow(COMPUTER_OFF);
  await computer.setSettings({ enabled: true });
  expect(invalidate).toHaveBeenCalledWith(["computer"]);
  expect(computer.available()).toBe(true);
  expect((await computer.run("thread:a", { action: "apps" })).text).toContain("No app has a window");
  await computer.setSettings({ enabled: false });
  expect(() => computer.run("thread:a", { action: "apps" })).toThrow(COMPUTER_OFF);
});

it("stops a command part way through once the switch goes off", async () => {
  const computer = new ComputerService({ db: Db.memory(), engine: async (_surface, call) => (call.tool === "status" ? engine(_surface, call) : { ok: true, data: {} }), invalidate: vi.fn() });
  await computer.setSettings({ enabled: true });
  const press = { step: "press", app: "Notes", keys: "a" } as const;
  const running = computer.run("thread:a", { action: "do", steps: [press, press, press] });
  await computer.setSettings({ enabled: false });
  const { text } = await running;
  expect(text).toContain(`failed: ${COMPUTER_OFF}`);
  expect(text).toContain("later steps did not run");
});

it("stops a command part way through once its turn is stopped", async () => {
  const pressed: string[] = [];
  const computer = new ComputerService({
    db: Db.memory(),
    engine: async (_surface, call) => {
      if (call.tool === "press") pressed.push(String(call.args["combo"]));
      return call.tool === "status" ? engine(_surface, call) : { ok: true, data: {} };
    },
    invalidate: vi.fn(),
  });
  await computer.setSettings({ enabled: true });
  const press = { step: "press", app: "Notes", keys: "a" } as const;
  const { text } = await computer.run("thread:a", { action: "do", steps: [press, press, press] }, () => pressed.length >= 1);
  expect(pressed).toHaveLength(1);
  expect(text).toContain("2. press a in Notes: failed: The turn was stopped.");
  expect(text).toContain("The 1 later steps did not run.");
});

it("reports what the system allows, leaving out what the engine cannot tell", async () => {
  const status = await new ComputerService({ db: Db.memory(), engine, invalidate: () => undefined }).status();
  expect(status).toEqual({
    settings: { enabled: false },
    supported: true,
    permissions: [
      { name: "accessibility", state: "granted" },
      { name: "screen_recording", state: "denied" },
    ],
    problem: null,
  });
});

it("is unsupported where the host has no engine, or says it carries none for this system", async () => {
  const none = new ComputerService({ db: Db.memory(), invalidate: () => undefined });
  expect(none.supported).toBe(false);
  expect(() => none.run("thread:a", { action: "apps" })).toThrow("cannot operate");
  const missing = new ComputerService({ db: Db.memory(), engine: async () => ({ ok: false, error: { code: "NO_ENGINE", message: "none" } }), invalidate: () => undefined });
  expect((await missing.status()).supported).toBe(false);
});

it("lets every mode but Plan act in the computer's apps without asking", () => {
  expect((["plan", "review", "trusted", "autonomous"] as const).map((mode) => appActionPolicy("computer_input", mode))).toEqual(["block", "allow", "allow", "allow"]);
});
