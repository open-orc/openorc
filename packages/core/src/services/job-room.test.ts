import { describe, expect, it } from "vitest";
import { JobRoom, jobCommand, type RoomAnswer, type RoomClock } from "./job-room.js";
import type { MachineLoadReading, MemoryState, RunningCommand, ThreadCost } from "./machine-load.js";

const GB = 1024 ** 3;

interface Running {
  threadId: string;
  /** The command line its agent started it with. */
  line: string;
  gb: number;
  startedAt: number;
  /** Share of one core: a job at work holds one, a server at rest next to none. */
  cpu: number;
}

/** A 36 GB computer, whose threads' heavy jobs may hold 12 GB together, and the commands its threads run right now. */
function computer(sizes = new Map<string, number>()) {
  const world = { time: 0, state: "normal" as MemoryState, readable: true, commands: new Map<number, Running>() };
  const sleepers: { until: number; wake(): void }[] = [];
  const clock: RoomClock = { now: () => world.time, sleep: (ms) => new Promise((wake) => sleepers.push({ until: world.time + ms, wake })) };
  const costs = (): Map<string, ThreadCost> => {
    const threads = new Map<string, ThreadCost>();
    for (const [pid, { threadId, line, gb, startedAt, cpu }] of world.commands) {
      const cost = threads.get(threadId) ?? { memoryBytes: 0, cpuPercent: 0, commands: [], jobs: [] };
      const command: RunningCommand = { pid, line, name: "job", memoryBytes: gb * GB, cpuPercent: cpu, runningSeconds: Math.floor((world.time - startedAt) / 1000) };
      cost.commands.push(command);
      if (gb >= 0.25 || cpu >= 50) cost.jobs.push(command);
      threads.set(threadId, { ...cost, memoryBytes: cost.memoryBytes + command.memoryBytes, cpuPercent: cost.cpuPercent + cpu });
    }
    return threads;
  };
  const read = async (): Promise<MachineLoadReading> => ({ memory: { totalBytes: 36 * GB, availableBytes: 8 * GB, state: world.state }, threads: world.readable ? costs() : null });
  /** Lets `ms` pass in steps of half a second, waking whoever is due. */
  const pass = async (ms: number) => {
    for (let step = 0; step < ms / 500; step++) {
      world.time += 500;
      for (const sleeper of sleepers.splice(0)) (sleeper.until <= world.time ? sleeper.wake : () => sleepers.push(sleeper))();
      await new Promise((settled) => setImmediate(settled));
    }
  };
  let pids = 100;
  /** A thread's agent starts a command, now or `ago` seconds back: one worded `as` given, else as nothing a thread asked for. */
  const run = (threadId: string, gb: number, { ago = 0, cpu = 100, as = "node scripts/other.mjs" } = {}) => {
    world.commands.set(++pids, { threadId, line: shell(as), gb, startedAt: world.time - ago * 1000, cpu });
    return pids;
  };
  const room = new JobRoom(read, sizes, clock);
  /** A thread is told to start, and a moment later starts its job at `gb`, worded as it asked. */
  const start = async (threadId: string, command: string, gb: number) => {
    expect(await room.ask(thread(threadId), command)).toMatchObject({ start: true });
    await pass(1_500);
    return run(threadId, gb, { as: command });
  };
  /** An agent that asks again four seconds after each "no room yet", as the tool tells it to. */
  const keepAsking = (threadId: string, command: string) => {
    const asking = { startedAt: null as number | null, refused: 0 };
    const ask = (): void =>
      void room.ask(thread(threadId), command).then(async (answer) => {
        if (answer.start) asking.startedAt = world.time;
        else {
          asking.refused += 1;
          await clock.sleep(4_000);
          ask();
        }
      });
    ask();
    return asking;
  };
  return { world, pass, run, start, keepAsking, room, end: (pid: number) => world.commands.delete(pid) };
}

const thread = (id: string, projectId = "studio") => ({ id, projectId });

/** The shell an agent runs a command through, as Claude does, and as ps prints its command line: a line break reads `\012`. */
const shell = (command: string) =>
  `/bin/zsh -c source snapshot.sh && { unalias -- which; } 2>/dev/null || true && eval '${command.replaceAll("'", `'"'"'`)}' < /dev/null && pwd -P >| /tmp/cwd`.replaceAll("\n", "\\012");

/** What a question has been answered so far, if anything. */
function watch(question: Promise<RoomAnswer>) {
  const seen: { answer: RoomAnswer | null } = { answer: null };
  void question.then((answer) => (seen.answer = answer));
  return seen;
}

describe("jobCommand", () => {
  it("remembers a command without what is set before it or what its output goes into", () => {
    expect(jobCommand("export PATH=/opt/node/bin:$PATH && NODE_OPTIONS=--max-old-space-size=8192 pnpm lint")).toBe("pnpm lint");
    expect(jobCommand("cd apps/desktop && npx vitest run   --maxWorkers=3 2>&1 | tail -20")).toBe("npx vitest run --maxWorkers=3");
    expect(jobCommand("pnpm typecheck > /tmp/out.txt")).toBe("pnpm typecheck");
    expect(jobCommand('NODE_OPTIONS="--max-old-space-size=8192 --trace-gc" pnpm lint')).toBe("pnpm lint");
    expect(jobCommand("(cd apps/desktop && pnpm test)")).toBe("pnpm test");
    expect(jobCommand("pnpm lint &> /tmp/lint.log")).toBe("pnpm lint");
  });

  it("keeps every step that does work, so a chain is one job and a word printed after it is none", () => {
    expect(jobCommand("pnpm typecheck && pnpm lint && pnpm test")).toBe("pnpm typecheck && pnpm lint && pnpm test");
    expect(jobCommand('pnpm lint; echo "exit $?"')).toBe("pnpm lint");
    expect(jobCommand("echo done")).toBe("echo done");
    expect(jobCommand("cd apps/desktop\npnpm typecheck\npnpm lint")).toBe("pnpm typecheck && pnpm lint");
    expect(jobCommand("cd проект && pnpm lint && ./сборка")).toBe("pnpm lint && ./сборка");
  });

  it("reads a command written as a script: a line goes on after a backslash, and a brace or a word of the shell is no step", () => {
    expect(jobCommand("pnpm --filter desktop --filter core \\\n  --filter mcp test")).toBe("pnpm --filter desktop --filter core --filter mcp test");
    expect(jobCommand("{ pnpm lint; }")).toBe("{ pnpm lint");
    expect(jobCommand("for app in desktop website\ndo\n  pnpm --filter $app test\ndone")).toBe("for app in desktop website && pnpm --filter $app test");
  });
});

describe("JobRoom", () => {
  it("starts a thread at once when no other holds a job, however pressed the computer is", async () => {
    const { world, room } = computer();
    world.state = "critical";
    expect(await room.ask(thread("a"), "pnpm lint")).toMatchObject({ start: true, waitedMs: 0 });
  });

  it("counts a thread told to start before its job shows, so threads asking together do not all start", async () => {
    const { pass, room } = computer();
    const answers = ["pnpm typecheck", "pnpm lint", "pnpm test", "pnpm build"].map((command, index) => watch(room.ask(thread(`t${index}`), command)));
    await pass(500);
    // Three jobs nobody has measured, at 4 GB each, fill the 12 GB the jobs may hold; the fourth waits.
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, true, true, undefined]);
  });

  it("runs a job nobody has measured one at a time, and the rest of its kind together once it is", async () => {
    const { pass, run, end, room } = computer();
    const answers = ["a", "b", "c"].map((id) => watch(room.ask(thread(id), "pnpm typecheck")));
    await pass(1_500);
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, undefined, undefined]);
    const job = run("a", 3);
    await pass(3_000);
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, undefined, undefined]);
    end(job);
    await pass(3_000);
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, true, true]);
  });

  it("follows a job by the command its thread started, so a light moment between two of its steps does not end its turn", async () => {
    const { world, pass, start, end, room } = computer(new Map([["studio pnpm lint", 8 * GB]]));
    const lint = await start("a", "pnpm lint", 1);
    await pass(3_000);
    world.commands.get(lint)!.gb = 0.1;
    const waiting = watch(room.ask(thread("b"), "pnpm lint"));
    await pass(8_000);
    // The room is still a's: lint is remembered at 8 GB, and a second one would pass the 12 GB.
    expect(waiting.answer).toBeNull();
    world.commands.get(lint)!.gb = 8;
    await pass(10_000);
    expect(waiting.answer).toBeNull();
    end(lint);
    await pass(3_000);
    expect(waiting.answer).toMatchObject({ start: true });
  });

  it("leaves what a thread already ran out of its turn, so a server beside the job does not keep the job's room", async () => {
    const sizes = new Map([["studio pnpm lint", 8 * GB]]);
    const { pass, run, start, end, room } = computer(sizes);
    run("a", 0.3, { ago: 30, cpu: 2 });
    const lint = await start("a", "pnpm lint", 8);
    const waiting = watch(room.ask(thread("b"), "pnpm lint"));
    await pass(6_000);
    expect(waiting.answer).toBeNull();
    end(lint);
    await pass(3_000);
    // a's server still runs; its lint has ended, and the size kept is the lint's alone.
    expect(waiting.answer).toMatchObject({ start: true });
    expect(sizes.get("studio pnpm lint")! / GB).toBeCloseTo(8);
  });

  it("remembers each job of a thread that asks for its next one right after", async () => {
    const sizes = new Map<string, number>();
    const { pass, start, end } = computer(sizes);
    const typecheck = await start("a", "pnpm typecheck", 7.6);
    await pass(3_000);
    end(typecheck);
    await pass(2_000);
    const lint = await start("a", "pnpm lint", 8.4);
    await pass(3_000);
    end(lint);
    await pass(2_000);
    await start("a", "pnpm test", 2);
    expect([...sizes].map(([job, bytes]) => [job, Math.round((bytes / GB) * 10) / 10])).toEqual([
      ["studio pnpm typecheck", 7.6],
      ["studio pnpm lint", 8.4],
    ]);
  });

  it("makes two jobs of one thread wait for each other, as its subagents' jobs do", async () => {
    const { pass, run, room } = computer(new Map([["studio pnpm lint", 8.4 * GB]]));
    const answers = [watch(room.ask(thread("a"), "pnpm lint"))];
    await pass(1_500);
    run("a", 8.4);
    await pass(1_500);
    answers.push(watch(room.ask(thread("a"), "pnpm lint")));
    await pass(3_000);
    answers.push(watch(room.ask(thread("a"), "pnpm lint")));
    await pass(3_000);
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, undefined, undefined]);
  });

  it("knows a light job by its wording and remembers it as light, so the next of its kind do not take turns", async () => {
    const sizes = new Map<string, number>();
    const { pass, run, end, room } = computer(sizes);
    await room.ask(thread("a"), "pnpm test -t 'takes turns'");
    const second = watch(room.ask(thread("b"), "pnpm test -t 'takes turns'"));
    await pass(2_000);
    // Worded with a folder before it and its output cut, and quoted again by the shell it runs through.
    const test = run("a", 0.05, { as: "cd packages/core && pnpm test -t 'takes turns' 2>&1 | tail -20" });
    await pass(25_000);
    // It still runs past the 20 s a command has to show its weight: it is the job all the same, and b waits for its size.
    expect(second.answer).toBeNull();
    end(test);
    await pass(3_000);
    expect(second.answer).toMatchObject({ start: true });
    expect(sizes.get("studio pnpm test -t 'takes turns'")! / GB).toBeCloseTo(0.05);
    expect(await room.ask(thread("c"), "pnpm test -t 'takes turns'")).toMatchObject({ start: true, waitedMs: 0 });
  });

  it("keeps what a job came to hold by its end, however light it started and whatever it was taken for before", async () => {
    const job = "studio pod install && pnpm build";
    const sizes = new Map([[job, 0.01 * GB]]);
    const { world, pass, run, end, room } = computer(sizes);
    await room.ask(thread("a"), "pod install && pnpm build");
    await pass(2_000);
    const build = run("a", 0.01, { as: "pod install && pnpm build" });
    await pass(25_000);
    world.commands.get(build)!.gb = 5;
    await pass(5_000);
    end(build);
    await pass(3_000);
    expect(sizes.get(job)! / GB).toBeCloseTo(5);
  });

  it("takes the command worded as asked for the job, not a heavier one its thread starts beside it", async () => {
    const sizes = new Map<string, number>();
    const { world, pass, run, end, room } = computer(sizes);
    await room.ask(thread("a"), "pnpm lint");
    await pass(1_500);
    const other = run("a", 2);
    const lint = run("a", 0.1, { as: "NODE_OPTIONS='--max-old-space-size=8192' pnpm lint" });
    await pass(3_000);
    world.commands.get(lint)!.gb = 8;
    await pass(3_000);
    end(other);
    await pass(3_000);
    expect(sizes.size).toBe(0);
    end(lint);
    await pass(3_000);
    expect(sizes.get("studio pnpm lint")! / GB).toBeCloseTo(8);
  });

  it("leaves a command worded as another job its thread was told to start to that job", async () => {
    const sizes = new Map<string, number>();
    const { pass, run, end, room } = computer(sizes);
    // Two jobs of one thread, as two of its subagents ask: lint is never started, and the tests show their weight at once.
    await room.ask(thread("a"), "pnpm lint");
    await room.ask(thread("a"), "pnpm --filter @openorc/mcp test");
    await pass(1_500);
    const tests = run("a", 0.44, { as: "pnpm --filter @openorc/mcp test" });
    await pass(3_000);
    end(tests);
    await pass(3_000);
    expect([...sizes.keys()]).toEqual(["studio pnpm --filter @openorc/mcp test"]);
  });

  it("knows a job on a line of its own in the command its thread runs", async () => {
    const sizes = new Map<string, number>();
    const { pass, run, end, room } = computer(sizes);
    await room.ask(thread("a"), "pnpm test");
    await pass(1_500);
    const test = run("a", 0.1, { as: "cd /tmp\npnpm test\necho done" });
    await pass(3_000);
    end(test);
    await pass(3_000);
    expect(sizes.get("studio pnpm test")! / GB).toBeCloseTo(0.1);
  });

  it("knows a job written over two lines with a backslash, and takes no command for the brace that closes a script", async () => {
    const sizes = new Map<string, number>();
    const { pass, run, end, room } = computer(sizes);
    for (const [id, command] of [
      ["a", "pnpm --filter core \\\n  --filter mcp test"],
      ["b", "{ pnpm lint; }"],
    ] as const) {
      await room.ask(thread(id, id), command);
      await pass(1_500);
      const helper = run(id, 0.03, { as: "git status" });
      await pass(3_000);
      end(helper);
      const job = run(id, 0.1, { as: command });
      await pass(3_000);
      end(job);
      await pass(3_000);
    }
    expect([...sizes].map(([job, bytes]) => [job, bytes / GB])).toEqual([
      ["a pnpm --filter core --filter mcp test", expect.closeTo(0.1)],
      ["b { pnpm lint", expect.closeTo(0.1)],
    ]);
  });

  it("does not know a job by its words inside longer ones", async () => {
    const sizes = new Map<string, number>();
    const { pass, run, end, room } = computer(sizes);
    await room.ask(thread("a"), "pnpm build");
    await pass(1_500);
    const icons = run("a", 0.1, { as: "pnpm build:icons" });
    await pass(3_000);
    end(icons);
    await pass(20_000);
    expect(sizes.size).toBe(0);
  });

  it("frees the room of a thread that never started its job, without taking a helper it started for the job", async () => {
    const sizes = new Map<string, number>();
    const { pass, run, end, room } = computer(sizes);
    for (const command of ["pnpm test", "pnpm lint", "pnpm typecheck"]) await room.ask(thread(command), command);
    const waiting = watch(room.ask(thread("d"), "pnpm build"));
    await pass(1_500);
    const helper = run("pnpm lint", 0.04);
    await pass(2_000);
    end(helper);
    await pass(15_500);
    expect(waiting.answer).toBeNull();
    await pass(4_000);
    expect(waiting.answer).toMatchObject({ start: true });
    expect(sizes.size).toBe(0);
    // Lint is still unmeasured: the next two to ask for it take turns.
    const lints = ["e", "f"].map((id) => watch(room.ask(thread(id), "pnpm lint")));
    await pass(1_000);
    expect(lints.map((seen) => seen.answer?.start)).toEqual([true, undefined]);
  });

  it("takes the heaviest command for the job where none is worded as asked, and gives one started late the time to show its weight", async () => {
    const { world, pass, run, room } = computer();
    await room.ask(thread("a"), "pnpm lint");
    const waiting = watch(room.ask(thread("b"), "pnpm lint"));
    await pass(18_000);
    const lint = run("a", 0.1);
    await pass(6_000);
    world.commands.get(lint)!.gb = 8;
    await pass(20_000);
    // Past the 20 s a thread has to start in, a's lint is its job all the same, and b waits for it.
    expect(waiting.answer).toBeNull();
  });

  it("gives the room on as a job ends, and tells a thread that waited a whole hold that there is none yet", async () => {
    const { pass, start, end, room } = computer();
    const lint = await start("a", "pnpm lint", 10);
    const waiting = watch(room.ask(thread("b"), "pnpm test"));
    await pass(44_000);
    expect(waiting.answer).toBeNull();
    await pass(2_000);
    expect(waiting.answer?.start).toBe(false);
    expect(waiting.answer?.waitedMs).toBeGreaterThanOrEqual(45_000);

    const again = watch(room.ask(thread("b"), "pnpm test"));
    await pass(3_000);
    expect(again.answer).toBeNull();
    end(lint);
    await pass(3_000);
    expect(again.answer).toMatchObject({ start: true });
  });

  it("counts a command at what its job held the last time it ran", async () => {
    const { pass, start, end, room } = computer();
    const first = await start("a", "pnpm lint", 8);
    await pass(3_000);
    end(first);
    await pass(3_000);

    // Lint is now known to hold 8 GB: one runs, a second would pass the 12 GB, a 4 GB job of another command fits.
    await start("b", "pnpm lint", 8);
    const [lint, other] = [watch(room.ask(thread("c"), "NODE_OPTIONS=--max-old-space-size=8192 pnpm lint")), watch(room.ask(thread("d"), "pnpm typecheck"))];
    await pass(3_000);
    expect(lint.answer).toBeNull();
    expect(other.answer).toMatchObject({ start: true });
  });

  it("remembers a job's size for its own project, and lowers it a step at a time when a run comes out smaller", async () => {
    const sizes = new Map([["studio pnpm lint", 10 * GB]]);
    const { pass, run, end, room } = computer(sizes);
    // Kept from an earlier start: this project's lint is known to hold 10 GB, another project's is not known at all.
    const other = run("a", 3, { ago: 5 });
    const [known, elsewhere] = [watch(room.ask(thread("b"), "pnpm lint")), watch(room.ask(thread("c", "website"), "pnpm lint"))];
    await pass(1_500);
    expect(known.answer).toBeNull();
    expect(elsewhere.answer).toMatchObject({ start: true });

    // Its own run ends at 2 GB, cut short or truly lighter: the size goes down to 8 GB, not to 2.
    end(other);
    const theirs = run("c", 1);
    await pass(3_000);
    end(theirs);
    await pass(3_000);
    expect(known.answer).toMatchObject({ start: true });
    const mine = run("b", 2);
    await pass(3_000);
    end(mine);
    await pass(3_000);
    expect(sizes.get("studio pnpm lint")! / GB).toBeCloseTo(8);
    expect(sizes.get("website pnpm lint")! / GB).toBeCloseTo(1);
  });

  it("serves the thread that asked first, also when it has been asking for longer than a place is kept", async () => {
    const { world, pass, start, keepAsking } = computer();
    const lint = await start("a", "pnpm lint", 10);
    const first = keepAsking("b", "pnpm typecheck");
    await pass(30_000);
    const second = keepAsking("c", "pnpm test");
    await pass(120_000);
    expect([first.refused, second.refused]).toEqual([3, 2]);
    // 6 GB held: one more unmeasured job fits the 12 GB, and it goes to the thread that asked first.
    world.commands.get(lint)!.gb = 6;
    await pass(3_000);
    expect(first.startedAt).not.toBeNull();
    expect(second.startedAt).toBeNull();
  });

  it("does not let a job already told to wait be passed by smaller ones for as long as they keep coming", async () => {
    const sizes = new Map([
      ["studio pnpm build", 10 * GB],
      ["studio pnpm test", 3.5 * GB],
    ]);
    const { pass, start, end, keepAsking, room } = computer(sizes);
    const tests = [await start("a", "pnpm test", 3.5)];
    const build = keepAsking("big", "pnpm build");
    await pass(28_000);
    // Until the build has waited a whole hold, a job that fits beside what runs still starts.
    tests.push(await start("c", "pnpm test", 3.5));
    await pass(20_000);
    expect(build.refused).toBe(1);
    const behind = watch(room.ask(thread("d"), "pnpm test"));
    await pass(3_000);
    expect(behind.answer).toBeNull();
    for (const test of tests) end(test);
    await pass(3_000);
    expect(build.startedAt).not.toBeNull();
    expect(behind.answer).toBeNull();
  });

  it("takes a thread that leaves while it waits out of the line", async () => {
    const { pass, start, end, room } = computer(new Map([["studio pnpm lint", 8 * GB]]));
    const lint = await start("a", "pnpm lint", 8);
    let stopped = false;
    const gone = room.ask(thread("b"), "pnpm lint", () => !stopped).catch((reason: Error) => reason.message);
    const behind = watch(room.ask(thread("c"), "pnpm lint"));
    await pass(3_000);
    stopped = true;
    end(lint);
    await pass(3_000);
    expect(await gone).toBe("The call was given up before there was room.");
    // The room goes straight to c: nothing is kept for a thread that is no longer there.
    expect(behind.answer).toMatchObject({ start: true });
  });

  it("halves the jobs' share on a pressed computer, and does not wait out a command nobody asked for that has run for long", async () => {
    const { world, pass, run, room } = computer();
    const other = run("a", 5, { ago: 60 });
    world.state = "tight";
    const pressed = watch(room.ask(thread("b"), "pnpm test"));
    await pass(3_000);
    expect(pressed.answer).toBeNull();
    world.state = "normal";
    await pass(3_000);
    expect(pressed.answer).toMatchObject({ start: true });

    Object.assign(world.commands.get(other)!, { gb: 11, startedAt: world.time - 3_600_000 });
    expect(await room.ask(thread("c"), "pnpm build")).toMatchObject({ start: true });
  });

  it("keeps counting a job that was asked for past ten minutes while it works, and lets it go once it rests as a server does", async () => {
    const sizes = new Map([["studio pnpm e2e", 8 * GB]]);
    const { world, pass, start, room } = computer(sizes);
    const e2e = await start("a", "pnpm e2e", 8);
    await pass(601_000);
    const waiting = watch(room.ask(thread("b"), "pnpm e2e"));
    await pass(3_000);
    expect(waiting.answer).toBeNull();
    world.commands.get(e2e)!.cpu = 3;
    await pass(3_000);
    expect(waiting.answer).toMatchObject({ start: true });
  });

  it("gives no room and ends no turn on a read that could not see the processes", async () => {
    const { world, pass, start, end, room } = computer(new Map([["studio pnpm lint", 8 * GB]]));
    const lint = await start("a", "pnpm lint", 8);
    const waiting = watch(room.ask(thread("b"), "pnpm lint"));
    await pass(3_000);
    world.readable = false;
    await pass(10_000);
    expect(waiting.answer).toBeNull();
    world.readable = true;
    await pass(3_000);
    // a's lint ran through the failed reads, and its turn with it.
    expect(waiting.answer).toBeNull();
    end(lint);
    await pass(3_000);
    expect(waiting.answer).toMatchObject({ start: true });
  });

  it("starts every job at once where the processes were never read, as on Windows: there is nothing to take turns on", async () => {
    const { world, room } = computer();
    world.readable = false;
    const answers = await Promise.all(["a", "b", "c", "d"].map((id) => room.ask(thread(id), "pnpm lint")));
    expect(answers.map((answer) => [answer.start, answer.waitedMs])).toEqual(Array(4).fill([true, 0]));
  });
});
