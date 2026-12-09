import { spawn } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import { runningProcesses } from "./process-tree.js";
import { nodeSystem } from "./system.js";

afterEach(() => vi.unstubAllEnvs());

it.skipIf(process.platform === "win32")("reads the letters of a command line as they were written, whatever locale the app was opened with", async () => {
  for (const name of ["LANG", "LC_ALL", "LC_CTYPE"]) vi.stubEnv(name, undefined);
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)", "größe", "./сборка"], { stdio: "ignore" });
  try {
    expect((await runningProcesses(nodeSystem)).get(child.pid!)?.command).toContain("größe ./сборка");
  } finally {
    child.kill();
  }
});
