import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ComputerEngineHost, engineBinary, engineEnvironment, windowFrame, type ComputerEngineOptions } from "./computer-engine";
import { createComputerEngine } from "./computer-host";

vi.mock("electron", () => ({ app: { getPath: () => folder, isPackaged: false } }));

/** A program that speaks the engine's protocol, answers each call with how it was started, and logs each call it gets. */
const STAND_IN = `#!/usr/bin/env node
const fs = require("node:fs");
const flags = process.argv.slice(2);
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") return reply(id, {});
  if (method !== "tools/call") return;
  fs.appendFileSync(process.env.STAND_IN_LOG, flags.join(" ") + " | " + params.name + "\\n");
  const text = (body) => ({ type: "text", text: JSON.stringify(body) });
  if (params.name === "desktop_session_start" && process.env.STAND_IN_REFUSES) return reply(id, { content: [text({ ok: false, error: { code: "PERM_DENIED", message: "Accessibility is off" } })] });
  if (params.name === "desktop_session_start") return reply(id, { content: [text({ ok: true, data: { session_id: "run-1" } })] });
  if (params.name === "desktop_screenshot") return reply(id, { content: [text({ ok: true, data: { width: 4, height: 2, scale_factor: 2 } }), { type: "image", data: "cGljdHVyZQ==", mimeType: "image/png" }] });
  if (params.name === "desktop_wait") return setTimeout(() => reply(id, { content: [text({ ok: true, data: {} })] }), 150);
  if (params.name === "desktop_click") return reply(id, { content: [text({ ok: false, error: { code: "STALE_REF", message: "gone" } })] });
  reply(id, { content: [text({ ok: true, data: { args: params.arguments, home: process.env.AGENT_DESKTOP_HOME } })] });
});
`;

let folder: string;
let host: ComputerEngineHost | undefined;
afterEach(() => {
  host?.close();
  host = undefined;
  rmSync(folder, { recursive: true, force: true });
});

function standIn(options: Pick<ComputerEngineOptions, "idleMs" | "shrink"> = {}, env: NodeJS.ProcessEnv = {}) {
  folder = mkdtempSync(join(tmpdir(), "computer-engine-"));
  const binary = join(folder, "engine");
  writeFileSync(binary, STAND_IN);
  chmodSync(binary, 0o755);
  const log = join(folder, "calls.log");
  writeFileSync(log, "");
  host = new ComputerEngineHost({ binary, home: join(folder, "home"), env: { STAND_IN_LOG: log, ...env }, ...options });
  return { host, home: join(folder, "home"), calls: () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
}

it("clears both ended and interrupted sessions at startup before any conversation runs", () => {
  folder = mkdtempSync(join(tmpdir(), "computer-engine-"));
  const home = join(folder, "computer");
  const sessions = join(home, "sessions");
  for (const [name, manifest] of [
    ["ended", '{"ended_at":1}'],
    ["interrupted", "{}"],
  ] as const) {
    const session = join(sessions, name);
    mkdirSync(session, { recursive: true });
    writeFileSync(join(session, "session.json"), manifest);
    writeFileSync(join(session, "refmap.json"), "window contents");
  }
  writeFileSync(join(home, "settings"), "keep");
  createComputerEngine();
  expect(existsSync(sessions)).toBe(false);
  expect(readFileSync(join(home, "settings"), "utf8")).toBe("keep");
});

it.skipIf(process.platform === "win32")("gives each conversation a session, with one process for quiet calls and one for real input", async () => {
  const { host, home, calls } = standIn();
  expect(await host.run("thread:a", { tool: "snapshot", args: { app: "Notes" } })).toEqual({ ok: true, data: { args: { app: "Notes" }, home } });
  expect(statSync(home).mode & 0o777).toBe(0o700);
  expect(await host.run("thread:a", { tool: "click", args: {}, real: true })).toEqual({ ok: false, error: { code: "STALE_REF", message: "gone" } });
  await host.run("app", { tool: "status", args: {} });
  expect(calls()).toEqual(["mcp | desktop_session_start", "--session run-1 mcp | desktop_snapshot", "--session run-1 --headed mcp | desktop_click", "mcp | desktop_status"]);
});

it.skipIf(process.platform === "win32")("passes a capture on with its size, or as the smaller picture it is given a way to make", async () => {
  const plain = standIn();
  expect(await plain.host.run("app", { tool: "screenshot", args: {} })).toEqual({
    ok: true,
    data: { width: 4, height: 2, scale_factor: 2 },
    image: { data: "cGljdHVyZQ==", mimeType: "image/png", width: 4, height: 2 },
  });
  plain.host.close();
  rmSync(folder, { recursive: true, force: true });
  const shrink = vi.fn(() => ({ data: "small", mimeType: "image/jpeg", width: 2, height: 1 }));
  const shrunk = standIn({ shrink });
  expect((await shrunk.host.run("app", { tool: "screenshot", args: {} })).image).toEqual({ data: "small", mimeType: "image/jpeg", width: 2, height: 1 });
  expect(shrink).toHaveBeenCalledWith(Buffer.from("picture"), 2);
});

it.skipIf(process.platform === "win32")("ends a conversation's session once it has been quiet, and starts another at its next call", async () => {
  const { host, calls } = standIn({ idleMs: 30 });
  await host.run("thread:a", { tool: "snapshot", args: {} });
  await vi.waitFor(() => expect(calls()).toContain("mcp | desktop_session_end"));
  await vi.waitFor(() => expect(calls().at(-1)).toBe("mcp | desktop_session_gc"));
  await host.run("thread:a", { tool: "snapshot", args: {} });
  expect(calls().filter((line) => line === "mcp | desktop_session_start")).toHaveLength(2);
});

it.skipIf(process.platform === "win32")("keeps a session whose call outlasts the quiet while", async () => {
  const { host, calls } = standIn({ idleMs: 40 });
  await host.run("thread:a", { tool: "snapshot", args: {} });
  expect(await host.run("thread:a", { tool: "wait", args: {} })).toEqual({ ok: true, data: {} });
  expect(calls()).not.toContain("mcp | desktop_session_end");
});

it("says why the engine could not be started", async () => {
  folder = mkdtempSync(join(tmpdir(), "computer-engine-"));
  host = new ComputerEngineHost({ binary: join(folder, "missing"), home: join(folder, "home") });
  expect(await host.run("app", { tool: "status", args: {} })).toEqual({ ok: false, error: { code: "ENGINE", message: "The computer engine could not start: its program is missing." } });
});

it.skipIf(process.platform === "win32")("passes on the engine's own refusal to start a session", async () => {
  const { host } = standIn({}, { STAND_IN_REFUSES: "1" });
  expect(await host.run("thread:a", { tool: "snapshot", args: {} })).toEqual({ ok: false, error: { code: "PERM_DENIED", message: "Accessibility is off" } });
});

it("finds the engine's program for a system, and its helper on macOS", () => {
  folder = mkdtempSync(join(tmpdir(), "computer-engine-"));
  writeFileSync(join(folder, "agent-desktop-win32-x64.exe"), "");
  writeFileSync(join(folder, "agent-desktop-darwin-arm64"), "");
  expect(engineBinary(folder, "win32", "x64")).toBe(join(folder, "agent-desktop-win32-x64.exe"));
  expect(engineBinary(folder, "linux", "x64")).toBeNull();
  expect(engineBinary(folder, "freebsd", "x64")).toBeNull();
  const binary = engineBinary(folder, "darwin", "arm64")!;
  expect(engineEnvironment(binary, "darwin", "arm64")).toEqual({ AGENT_DESKTOP_MACOS_HELPER_PATH: join(folder, "agent-desktop-macos-helper-darwin-arm64") });
  expect(engineEnvironment(binary, "linux", "x64")).toEqual({});
});

/** A capture as the engine takes one: the shadow fades in over `margin` pixels, then the outline, then the window at `inside`. */
function capture(width: number, height: number, margin: { side: number; top: number; bottom: number }, inside: number): Uint8Array {
  const bitmap = new Uint8Array(width * height * 4);
  const out = (x: number, y: number) => Math.max(margin.side - x, x - (width - 1 - margin.side), margin.top - y, y - (height - 1 - margin.bottom));
  const alpha = (away: number) => {
    if (away <= 0) return inside;
    return away === 1 ? 221 : Math.max(0, 68 - away * 8);
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) bitmap[(y * width + x) * 4 + 3] = alpha(out(x, y));
  return bitmap;
}

it("finds the window inside a capture that has its shadow around it", () => {
  const margin = { side: 8, top: 6, bottom: 10 };
  const frame = { x: 8, y: 6, width: 24, height: 14 };
  expect(windowFrame(capture(40, 30, margin, 255), 40, 30)).toEqual(frame);
  // A see-through window is found the same way, since its outline is as sharp.
  expect(windowFrame(capture(40, 30, margin, 153), 40, 30)).toEqual(frame);
});

it("keeps the whole picture of a window with no shadow", () => {
  expect(windowFrame(new Uint8Array(10 * 8 * 4).fill(255), 10, 8)).toEqual({ x: 0, y: 0, width: 10, height: 8 });
  expect(windowFrame(new Uint8Array(10 * 8 * 4), 10, 8)).toEqual({ x: 0, y: 0, width: 10, height: 8 });
});
