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

function system(platform: NodeJS.Platform, answers: Record<string, { code?: number; stdout: string }>): DeviceSystem {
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
const mac = (level: number, spare: number, more: Record<string, { stdout: string }> = {}) => system("darwin", { sysctl: { stdout: `${level}\n` }, vm_stat: pages(spare), ...more });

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
    expect([...costs.keys()]).toEqual(["a", "b"]);
    const lint = (kb(8) + kb(0.1) + 3072) * 1024;
    expect(costs.get("a")).toEqual({
      memoryBytes: lint + (kb(0.2) + kb(0.05)) * 1024,
      cpuPercent: 101.5,
      jobs: [{ name: "eslint", memoryBytes: lint, cpuPercent: 99.5, runningSeconds: 80 }],
    });
    expect(costs.get("b")).toEqual({ memoryBytes: kb(0.3) * 1024, cpuPercent: 0, jobs: [] });
  });

  it("tells no thread's cost where processes cannot be read", async () => {
    expect((await readMachineLoad(agents, system("win32", {}))).threads.size).toBe(0);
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
    const reading: typeof readMachineLoad = (processes) => readMachineLoad(processes, mac(2, 6, { ps: { stdout: PROCESSES } }));
    const host = createMachineLoadHost({
      db,
      runService: { threadProcesses: () => live },
      threadService: { sourceThreadFor: () => mine },
      assertRunAvailable: () => undefined,
      cores: 4,
      read: reading,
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
      runService: { threadProcesses: () => live },
      threadService: { sourceThreadFor: () => mine },
      assertRunAvailable: () => undefined,
      read: reading,
      clock,
    });
    expect(await asking.machineLoad!("run", "pnpm test")).toMatchObject({ start: false, waited: expect.stringMatching(/^\d+s$/), memory: { state: "tight" } });
  });
});
