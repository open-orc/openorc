import { Db, projects, threads } from "@openorc/db";
import { describe, expect, it } from "vitest";
import type { DeviceSystem } from "../devices/system.js";
import { createMachineLoadHost } from "../mcp-host/machine-load.js";
import { computerMemory, readMachineLoad } from "./machine-load.js";

const GB = 1024 ** 3;
const KB_PER_GB = 1024 * 1024;
/** Memory as ps writes it: whole kilobytes. */
const kb = (gigabytes: number) => Math.round(gigabytes * KB_PER_GB);

// Thread A's agent lints through a shell while its tool server idles; thread B's agent is at rest; C's has exited.
const PROCESSES = [
  `  100     1   2.0 ${kb(0.2)}    40:00 /bin/claude -p`,
  `  110   100   0.0 3072    01:20 /bin/zsh -c eval 'pnpm lint'`,
  `  111   110   0.5 ${kb(0.1)}    01:20 node /repo/node_modules/.bin/pnpm lint`,
  `  112   111  99.0 ${kb(8)}    01:19 node /repo/node_modules/eslint/bin/eslint.js . --max-warnings 0`,
  `  120   100   0.0 ${kb(0.05)}    40:00 node /tools/codegraph.js serve`,
  `  200     1   0.0 ${kb(0.3)} 01:00:00 /bin/codex app-server`,
  `  900     1  50.0 ${kb(4)}    10:00 /Applications/Other.app/Contents/MacOS/Other`,
  "",
].join("\n");

function system(platform: NodeJS.Platform, answers: Record<string, { code?: number; stdout: string; timedOut?: boolean }>): DeviceSystem {
  const run: DeviceSystem["run"] = async (command) => {
    const answer = answers[command];
    return answer ? { code: 0, stderr: "", timedOut: false, ...answer } : { code: null, stdout: "", stderr: "", timedOut: false };
  };
  return { platform, home: "/home", run } as Partial<DeviceSystem> as DeviceSystem;
}

const node = { totalBytes: 36 * GB, freeBytes: 20 * GB };

/** vm_stat on a Mac with 16 KB pages: `spare` GB it can hand out, the rest held by apps and the compressor. */
const PAGES_PER_GB = GB / 16384;
const pages = (spare: number) => ({
  stdout: [
    "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
    `Pages free:                               ${PAGES_PER_GB * 0.25}.`,
    `Pages active:                             ${PAGES_PER_GB * 9}.`,
    `Pages inactive:                           ${PAGES_PER_GB * 8}.`,
    `Pages speculative:                        ${PAGES_PER_GB * 0.25}.`,
    `Pages purgeable:                          ${PAGES_PER_GB * 0.5}.`,
    `File-backed pages:                        ${PAGES_PER_GB * (spare - 1)}.`,
    `Pages occupied by compressor:             ${PAGES_PER_GB * 12}.`,
    "",
  ].join("\n"),
});
/** A Mac at pressure `level` (1 normal, 2 warning, 4 critical) with `spare` GB to hand out. */
const mac = (level: number, spare: number, more: Parameters<typeof system>[1] = {}) => system("darwin", { sysctl: { stdout: `${level}\n` }, vm_stat: pages(spare), ...more });

describe("computerMemory", () => {
  it("takes macOS's own word for how pressed it is, and counts what it can hand out without compressing", async () => {
    expect(await computerMemory(mac(1, 6), node)).toEqual({ totalBytes: 36 * GB, availableBytes: 6 * GB, state: "normal" });
    expect((await computerMemory(mac(2, 6), node)).state).toBe("tight");
    expect((await computerMemory(mac(4, 6), node)).state).toBe("critical");
  });

  it("calls a computer tight or nearly out by the share left, where its system has no word of its own", async () => {
    const meminfo = (available: number) => ({ stdout: `MemTotal:       ${16 * KB_PER_GB} kB\nMemFree:          1024 kB\nMemAvailable:   ${available * KB_PER_GB} kB\n` });
    expect(await computerMemory(system("linux", { cat: meminfo(8) }), node)).toEqual({ totalBytes: 16 * GB, availableBytes: 8 * GB, state: "normal" });
    expect((await computerMemory(system("linux", { cat: meminfo(2) }), node)).state).toBe("tight");
    expect((await computerMemory(system("linux", { cat: meminfo(0.5) }), node)).state).toBe("critical");
  });

  it("falls back to what Node counts when the computer's own reading fails, and on Windows", async () => {
    const counted = { totalBytes: 36 * GB, availableBytes: 20 * GB, state: "normal" };
    expect(await computerMemory(system("darwin", {}), node)).toEqual(counted);
    expect(await computerMemory(system("win32", {}), node)).toEqual(counted);
  });
});

const agents = [
  { threadId: "a", pid: 100 },
  { threadId: "b", pid: 200 },
  { threadId: "c", pid: 300 },
];

describe("readMachineLoad", () => {
  it("counts a thread's agent with everything it started, and names its heavy command by the program doing the work", async () => {
    const { threads: costs } = await readMachineLoad(agents, mac(1, 6, { ps: { stdout: PROCESSES } }));
    if (!costs) throw new Error("The processes were not read.");
    expect([...costs.keys()]).toEqual(["a", "b"]);
    const lint = (kb(8) + kb(0.1) + 3072) * 1024;
    const eslint = { pid: 110, line: "/bin/zsh -c eval 'pnpm lint'", name: "eslint", memoryBytes: lint, cpuPercent: 99.5, runningSeconds: 80 };
    const codegraph = { pid: 120, line: "node /tools/codegraph.js serve", name: "codegraph.js", memoryBytes: kb(0.05) * 1024, cpuPercent: 0, runningSeconds: 2400 };
    expect(costs.get("a")).toEqual({
      memoryBytes: lint + (kb(0.2) + kb(0.05)) * 1024,
      cpuPercent: 101.5,
      // Its tool server is a command it started too, though not one worth another thread's wait.
      commands: [eslint, codegraph],
      jobs: [eslint],
    });
    expect(costs.get("b")).toEqual({ memoryBytes: kb(0.3) * 1024, cpuPercent: 0, commands: [], jobs: [] });
  });

  it("names a program by its package where a folder above it has a space in its name, as the app's own worktrees do", async () => {
    const worktree = "/Users/me/Library/Application Support/OpenOrc/worktrees/studio/fix-nav";
    const processes = [
      `  100     1   2.0 ${kb(0.2)}    40:00 /bin/claude -p`,
      `  110   100   0.0 3072    00:20 /bin/zsh -c eval 'pnpm typecheck'`,
      `  111   110  99.0 ${kb(1.5)}    00:19 node ${worktree}/node_modules/typescript/bin/tsc -p ${worktree}/tsconfig.json --noEmit`,
      "",
    ].join("\n");
    const { threads: costs } = await readMachineLoad(agents, mac(1, 6, { ps: { stdout: processes } }));
    expect(costs?.get("a")?.jobs.map((job) => job.name)).toEqual(["tsc"]);
  });

  it("tells no thread's cost where processes cannot be read, or could not be this time", async () => {
    expect((await readMachineLoad(agents, system("win32", {}))).threads).toBeNull();
    expect((await readMachineLoad(agents, mac(1, 6, { ps: { code: 1, stdout: "" } }))).threads).toBeNull();
    // Cut off by its time limit, the list is not the whole computer: half of it is not taken for all of it.
    expect((await readMachineLoad(agents, mac(1, 6, { ps: { stdout: PROCESSES, timedOut: true } }))).threads).toBeNull();
  });
});

describe("the machine_load tool", () => {
  it("names the threads its caller can message and only counts the rest", async () => {
    const db = Db.memory();
    const project = (name: string) => projects.insert(db, { name, rootPath: `/work/${name}`, gitRemote: null, defaultBranch: "main", settings: {} });
    const thread = (projectId: string, title: string) => threads.insert(db, { projectId, title, agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
    const studio = project("studio");
    const mine = thread(studio.id, "Fix the nav");
    const beside = thread(studio.id, "Lint cleanup");
    const elsewhere = thread(project("other").id, "Private work");
    const live = [
      { threadId: mine.id, pid: 200 },
      { threadId: beside.id, pid: 100 },
      { threadId: elsewhere.id, pid: 900 },
    ];
    const pressed = mac(2, 6, { ps: { stdout: PROCESSES } });
    const host = createMachineLoadHost({
      db,
      runService: { threadProcesses: () => live, atWork: () => true },
      threadService: { sourceThreadFor: () => mine },
      assertRunAvailable: () => undefined,
      projectFor: () => studio.id,
      cores: 4,
      system: pressed,
    });

    expect(await host.machineLoad!("run")).toEqual({
      memory: { totalGb: expect.any(Number), availableGb: expect.any(Number), state: "tight" },
      threads: [
        { id: beside.id, title: "Lint cleanup", current: false, memoryGb: 8.4, jobs: [{ name: "eslint", memoryGb: 8.1, cpuPercent: 25, runningFor: "1m 20s" }] },
        { id: mine.id, title: "Fix the nav", current: true, memoryGb: 0.3, jobs: [] },
      ],
      otherThreads: { count: 1, memoryGb: 4, jobs: [] },
    });
    // Asked with a command, it answers whether the job may start: nothing fits beside 8 GB of lint on a pressed 36 GB computer.
    let time = 0;
    const clock = { now: () => (time += 5_000), sleep: async () => undefined };
    const asking = createMachineLoadHost({
      db,
      runService: { threadProcesses: () => live, atWork: () => true },
      threadService: { sourceThreadFor: () => mine },
      assertRunAvailable: () => undefined,
      projectFor: () => studio.id,
      system: pressed,
      clock,
    });
    expect(await asking.machineLoad!("run", "pnpm test")).toMatchObject({ start: false, waited: expect.stringMatching(/^\d+s$/), memory: { state: "tight" } });
  });

  it("answers a command with whether its job may start and how long the question waited, and lets a call that is given up go", async () => {
    const db = Db.memory();
    const studio = projects.insert(db, { name: "studio", rootPath: "/work/studio", gitRemote: null, defaultBranch: "main", settings: {} });
    const mine = threads.insert(db, { projectId: studio.id, title: "Fix the nav", agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
    const beside = threads.insert(db, { projectId: studio.id, title: "Lint cleanup", agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
    let working = true;
    const host = (asker: typeof mine) =>
      createMachineLoadHost({
        db,
        runService: {
          threadProcesses: () => [
            { threadId: mine.id, pid: 200 },
            { threadId: beside.id, pid: 100 },
          ],
          atWork: () => working,
        },
        threadService: { sourceThreadFor: () => asker },
        assertRunAvailable: () => undefined,
        projectFor: () => studio.id,
        system: mac(2, 6, { ps: { stdout: PROCESSES } }),
      });
    // The thread that lints has nothing beside it: its next job starts at once. The other waits for the lint.
    expect(await host(beside).machineLoad!("run", "pnpm test")).toMatchObject({ start: true, waited: "0s", threads: [{ current: true }, { current: false }] });
    const closed = new AbortController();
    const held = host(mine).machineLoad!("run", "pnpm test", closed.signal);
    closed.abort();
    await expect(held).rejects.toThrow("The call was given up before there was room.");
    // Stopped by its person, its agent is no longer at work under the call, though the call itself stays open.
    working = false;
    await expect(host(mine).machineLoad!("run", "pnpm test")).rejects.toThrow("The call was given up before there was room.");
  });

  it("counts the agent of a task no thread owns, and has it ask under its run", async () => {
    const db = Db.memory();
    const studio = projects.insert(db, { name: "studio", rootPath: "/work/studio", gitRemote: null, defaultBranch: "main", settings: {} });
    const mine = threads.insert(db, { projectId: studio.id, title: "Fix the nav", agent: "claude", model: null, mode: "act", permissionMode: "trusted" });
    const live = [
      { threadId: mine.id, pid: 200 },
      { threadId: "task-run", pid: 100 },
    ];
    const host = (source: typeof mine | null) =>
      createMachineLoadHost({
        db,
        runService: { threadProcesses: () => live, atWork: () => true },
        threadService: { sourceThreadFor: () => source },
        assertRunAvailable: () => undefined,
        projectFor: () => studio.id,
        cores: 4,
        system: mac(1, 6, { ps: { stdout: PROCESSES } }),
      });
    // The thread is told of the task's lint as it is of a thread's it cannot message.
    expect(await host(mine).machineLoad!("run")).toMatchObject({ otherThreads: { count: 1, memoryGb: 8.4, jobs: [{ name: "eslint", memoryGb: 8.1 }] } });
    // The task's own lint is its own to weigh: asked from its run, the next job has nothing beside it.
    expect(await host(null).machineLoad!("task-run", "pnpm test")).toMatchObject({ start: true, waited: "0s" });
  });
});
