import { Db, projects, threads } from "@openorc/db";
import { describe, expect, it } from "vitest";
import type { DeviceSystem } from "../devices/system.js";
import { createThreadOverviewHandlers } from "../handlers/thread-overview.js";
import { ThreadServers, serverName, type ServerFolder } from "./thread-servers.js";

const NOW = 1_700_000_000_000;
const LISTENING = ["p4101", "f23", "n*:5173", "f24", "n[::1]:5173", "p4188", "f19", "n127.0.0.1:6006", "p5200", "f21", "n*:3000", "p77", "f8", "n*:5432", ""].join("\n");
const FOLDERS = ["p4101", "fcwd", "n/work/studio", "p4188", "fcwd", "n/work/studio/packages/ui", "p5200", "fcwd", "n/worktrees/studio/fix-nav/apps/web", "p77", "fcwd", "n/work/studio-old", ""].join(
  "\n",
);
// The storybook's share is written as ps writes it where a comma marks the decimals.
const PROCESSES = [
  "  4101     1   0.0 217088    12:30 node /work/studio/node_modules/.bin/vite",
  "  4188  4000   3,5 397312 01:02:03 node /work/studio/node_modules/storybook/bin/index.cjs dev -p 6006",
  "  5200  4000 112.5 512000    00:42 next-server (v15.1.0)",
  "    77     1   0.0  10240 2-00:00:00 postgres -D /data",
  "",
].join("\n");

const VITE = { pid: 4101, port: 5173, name: "Vite", command: "node /work/studio/node_modules/.bin/vite", startedAt: NOW - 750_000, memoryBytes: 217088 * 1024 };
const STORYBOOK = { pid: 4188, port: 6006, name: "Storybook", command: "node /work/studio/node_modules/storybook/bin/index.cjs dev -p 6006", startedAt: NOW - 3_723_000, memoryBytes: 397312 * 1024 };
const NEXT = { pid: 5200, port: 3000, name: "Next.js", command: "next-server (v15.1.0)", startedAt: NOW - 42_000, memoryBytes: 512000 * 1024 };
const POSTGRES = { pid: 77, port: 5432, name: "postgres", command: "postgres -D /data", startedAt: NOW - 172_800_000, memoryBytes: 10240 * 1024 };

function system(signals: [number, string][] = []): DeviceSystem {
  const answers: Record<string, string> = { "-nP": LISTENING, "-a": FOLDERS };
  const run: DeviceSystem["run"] = async (command, args) =>
    ({ code: 0, stdout: command === "ps" ? PROCESSES : (answers[args[0] ?? ""] ?? ""), stderr: "" }) as Awaited<ReturnType<DeviceSystem["run"]>>;
  return { platform: "darwin", home: "/home", run, now: () => NOW, alive: () => false, signal: (pid, signal) => void signals.push([pid, signal]) } as Partial<DeviceSystem> as DeviceSystem;
}

describe("ThreadServers", () => {
  it("lists what listens from inside the folder, once per port, and nothing beside it", async () => {
    expect(await new ThreadServers(system()).list("/work/studio")).toEqual([VITE, STORYBOOK]);
  });

  it("stops a server the folder lists and refuses any other process", async () => {
    const signals: [number, string][] = [];
    const servers = new ThreadServers(system(signals));
    await servers.stop("/work/studio", 4188);
    expect(signals).toEqual([[4188, "SIGTERM"]]);
    await expect(servers.stop("/work/studio", 77)).rejects.toThrow("no longer running");
    expect(signals).toHaveLength(1);
  });

  const studio: ServerFolder = { path: "/work/studio", projectId: "studio", threadId: null };
  const worktree: ServerFolder = { path: "/worktrees/studio/fix-nav", projectId: "studio", threadId: "fix-nav" };

  it("lists the folders' servers with their share of a core, the busiest first, under the project or the thread whose worktree holds them", async () => {
    expect(await new ThreadServers(system()).listAcross([studio, worktree])).toEqual([
      { ...NEXT, cpuPercent: 112.5, projectId: "studio", threadId: "fix-nav" },
      { ...STORYBOOK, cpuPercent: 3.5, projectId: "studio", threadId: null },
      { ...VITE, cpuPercent: 0, projectId: "studio", threadId: null },
    ]);
  });

  it("lists a server under the longest folder that holds it, and equally busy ones by port", async () => {
    const nested: ServerFolder = { path: "/work/studio/packages/ui", projectId: "studio", threadId: "ui" };
    const old: ServerFolder = { path: "/work/studio-old", projectId: "old", threadId: null };
    expect(await new ThreadServers(system()).listAcross([studio, nested, old])).toEqual([
      { ...STORYBOOK, cpuPercent: 3.5, projectId: "studio", threadId: "ui" },
      { ...VITE, cpuPercent: 0, projectId: "studio", threadId: null },
      { ...POSTGRES, cpuPercent: 0, projectId: "old", threadId: null },
    ]);
  });

  it("stops a server the folders list and refuses any other process", async () => {
    const signals: [number, string][] = [];
    const servers = new ThreadServers(system(signals));
    await servers.stopAcross([studio, worktree], 5200);
    expect(signals).toEqual([[5200, "SIGTERM"]]);
    await expect(servers.stopAcross([studio, worktree], 77)).rejects.toThrow("That server is no longer running.");
    expect(signals).toHaveLength(1);
  });
});

describe("servers.list and servers.stop", () => {
  function fixture() {
    const db = Db.memory();
    const signals: [number, string][] = [];
    const invalidated: string[][] = [];
    const handlers = createThreadOverviewHandlers({
      db,
      review: {} as Parameters<typeof createThreadOverviewHandlers>[0]["review"],
      invalidate: (keys) => void invalidated.push(keys),
      servers: new ThreadServers(system(signals)),
    });
    const project = (name: string, rootPath: string) => projects.insert(db, { name, rootPath, gitRemote: null, defaultBranch: "main", settings: {} });
    const studio = project("studio", "/work/studio");
    const thread = threads.insert(db, { projectId: studio.id, title: "Fix the nav", agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
    threads.update(db, thread.id, { worktreePath: "/worktrees/studio/fix-nav" });
    return { db, handlers, signals, invalidated, project, studio, thread };
  }

  it("lists every project's servers, a thread's worktree under the thread, and one project's when it is named", async () => {
    const { handlers, project, studio, thread } = fixture();
    const old = project("studio-old", "/work/studio-old");
    const everywhere = await handlers["servers.list"]({});
    expect(everywhere.map((server) => [server.pid, server.projectId, server.threadId])).toEqual([
      [5200, studio.id, thread.id],
      [4188, studio.id, null],
      [4101, studio.id, null],
      [77, old.id, null],
    ]);
    expect(await handlers["servers.list"]({ projectId: old.id })).toEqual([{ ...POSTGRES, cpuPercent: 0, projectId: old.id, threadId: null }]);
  });

  it("lists nothing for a project taken off the list or one with no folder on this computer", async () => {
    const { db, handlers, project } = fixture();
    const removed = project("studio-old", "/work/studio-old");
    projects.setListed(db, removed.id, false);
    project("cloud", "");
    expect((await handlers["servers.list"]({})).map((server) => server.pid)).toEqual([5200, 4188, 4101]);
    expect(await handlers["servers.list"]({ projectId: removed.id })).toEqual([]);
    expect(await handlers["servers.list"]({ projectId: "held-in-the-cloud" })).toEqual([]);
  });

  it("stops a server the projects list, reads the list again, and refuses any other process", async () => {
    const { handlers, signals, invalidated } = fixture();
    await expect(handlers["servers.stop"]({ pid: 77 })).rejects.toThrow("That server is no longer running.");
    expect(signals).toEqual([]);
    expect(await handlers["servers.stop"]({ pid: 5200 })).toBeNull();
    expect(signals).toEqual([[5200, "SIGTERM"]]);
    expect(invalidated).toEqual([["servers"]]);
  });
});

describe("serverName", () => {
  it("names the framework, else the script, else the program", () => {
    expect(serverName("next-server (v15.1.0)")).toBe("Next.js");
    expect(serverName("node /x/node_modules/.bin/../electron-vite/bin/electron-vite.js dev")).toBe("electron-vite");
    expect(serverName("node serve.cjs")).toBe("serve.cjs");
    expect(serverName("python3 -m http.server 8765")).toBe("http.server");
    expect(serverName("/usr/local/bin/caddy run")).toBe("caddy");
    expect(serverName("node /Users/d/dev/vite-project/server.js")).toBe("server.js");
  });

  it("does not take a module loaded first for the script", () => {
    expect(serverName("node --require /x/suppress-warnings.cjs script.js")).toBe("script.js");
    expect(serverName("node -r ./register.cjs --import /x/hooks.mjs --enable-source-maps api/server.mjs --port 4000")).toBe("server.mjs");
    expect(serverName("node --require=/x/suppress-warnings.cjs script.js")).toBe("script.js");
    expect(serverName("node --require /x/suppress-warnings.cjs /x/node_modules/vitest/dist/workers/forks.js")).toBe("Vitest");
  });
});
