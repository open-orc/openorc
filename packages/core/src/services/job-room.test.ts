import { describe, expect, it } from "vitest";
import { JobRoom, jobCommand, type RoomAnswer, type RoomClock } from "./job-room.js";
import type { MachineLoadReading, MemoryState } from "./machine-load.js";

const GB = 1024 ** 3;

/** A 36 GB computer, whose threads' heavy jobs may hold 12 GB together, and the jobs its threads run right now. */
function computer(sizes = new Map<string, number>()) {
  const world = { time: 0, state: "normal" as MemoryState, jobs: new Map<string, { gb: number; seconds: number }>() };
  const sleepers: { until: number; wake(): void }[] = [];
  const clock: RoomClock = { now: () => world.time, sleep: (ms) => new Promise((wake) => sleepers.push({ until: world.time + ms, wake })) };
  const read = async (): Promise<MachineLoadReading> => ({
    memory: { totalBytes: 36 * GB, availableBytes: 8 * GB, state: world.state },
    threads: new Map(
      [...world.jobs].map(([threadId, job]) => [
        threadId,
        { memoryBytes: job.gb * GB, cpuPercent: 100, jobs: [{ name: "job", memoryBytes: job.gb * GB, cpuPercent: 100, runningSeconds: job.seconds }] },
      ]),
    ),
  });
  /** Lets `ms` pass in steps of half a second, waking whoever is due. */
  const pass = async (ms: number) => {
    for (let step = 0; step < ms / 500; step++) {
      world.time += 500;
      for (const sleeper of sleepers.splice(0)) (sleeper.until <= world.time ? sleeper.wake : () => sleepers.push(sleeper))();
      await new Promise((settled) => setImmediate(settled));
    }
  };
  return { world, pass, room: new JobRoom(read, sizes, clock) };
}

const thread = (id: string, projectId = "studio") => ({ id, projectId });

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
    const { world, pass, room } = computer();
    const answers = ["a", "b", "c"].map((id) => watch(room.ask(thread(id), "pnpm typecheck")));
    await pass(500);
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, undefined, undefined]);
    world.jobs.set("a", { gb: 3, seconds: 5 });
    await pass(3_000);
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, undefined, undefined]);
    world.jobs.delete("a");
    await pass(9_000);
    expect(answers.map((seen) => seen.answer?.start)).toEqual([true, true, true]);
  });

  it("keeps the room of a job that is out of sight for a moment, between two of its steps", async () => {
    const { world, pass, room } = computer(new Map([["studio pnpm lint", 8 * GB]]));
    await room.ask(thread("a"), "pnpm lint");
    world.jobs.set("a", { gb: 1, seconds: 2 });
    await pass(4_000);
    world.jobs.delete("a");
    const waiting = watch(room.ask(thread("b"), "pnpm lint"));
    await pass(2_000);
    // The room is still a's: lint is remembered at 8 GB, and a second one would pass the 12 GB.
    expect(waiting.answer).toBeNull();
    world.jobs.set("a", { gb: 8, seconds: 8 });
    await pass(10_000);
    expect(waiting.answer).toBeNull();
    world.jobs.delete("a");
    await pass(9_000);
    expect(waiting.answer).toMatchObject({ start: true });
  });

  it("stops taking turns for a job whose first run never showed, too short or too light to measure", async () => {
    const { pass, room } = computer();
    await room.ask(thread("a"), "pnpm test");
    const second = watch(room.ask(thread("b"), "pnpm test"));
    await pass(19_000);
    expect(second.answer).toBeNull();
    await pass(3_000);
    expect(second.answer).toMatchObject({ start: true });
    // b's job shows as little as a's did, and c does not wait for it.
    expect(await room.ask(thread("c"), "pnpm test")).toMatchObject({ start: true, waitedMs: 0 });
  });

  it("gives the room on as a job ends, and tells a thread that waited a whole hold that there is none yet", async () => {
    const { world, pass, room } = computer();
    await room.ask(thread("a"), "pnpm lint");
    world.jobs.set("a", { gb: 10, seconds: 5 });
    const waiting = watch(room.ask(thread("b"), "pnpm test"));
    await pass(44_000);
    expect(waiting.answer).toBeNull();
    await pass(2_000);
    expect(waiting.answer?.start).toBe(false);
    expect(waiting.answer?.waitedMs).toBeGreaterThanOrEqual(45_000);

    const again = watch(room.ask(thread("b"), "pnpm test"));
    await pass(3_000);
    expect(again.answer).toBeNull();
    world.jobs.delete("a");
    await pass(3_000);
    expect(again.answer).toMatchObject({ start: true });
  });

  it("counts a command at what its job held the last time it ran", async () => {
    const { world, pass, room } = computer();
    await room.ask(thread("a"), "pnpm lint");
    world.jobs.set("a", { gb: 8, seconds: 5 });
    await pass(6_000);
    world.jobs.delete("a");
    await pass(9_000);

    // Lint is now known to hold 8 GB: one runs, a second would pass the 12 GB, a 4 GB job of another command fits.
    await room.ask(thread("b"), "pnpm lint");
    world.jobs.set("b", { gb: 8, seconds: 5 });
    const [lint, other] = [watch(room.ask(thread("c"), "NODE_OPTIONS=--max-old-space-size=8192 pnpm lint")), watch(room.ask(thread("d"), "pnpm typecheck"))];
    await pass(3_000);
    expect(lint.answer).toBeNull();
    expect(other.answer).toMatchObject({ start: true });
  });

  it("remembers a job's size for its own project, and lowers it a step at a time when a run comes out smaller", async () => {
    const sizes = new Map([["studio pnpm lint", 10 * GB]]);
    const { world, pass, room } = computer(sizes);
    // Kept from an earlier start: this project's lint is known to hold 10 GB, another project's is not known at all.
    world.jobs.set("a", { gb: 3, seconds: 5 });
    const [known, elsewhere] = [watch(room.ask(thread("b"), "pnpm lint")), watch(room.ask(thread("c", "website"), "pnpm lint"))];
    await pass(3_000);
    expect(known.answer).toBeNull();
    expect(elsewhere.answer).toMatchObject({ start: true });

    // Its own run ends at 2 GB, cut short or truly lighter: the size goes down to 8 GB, not to 2.
    world.jobs.delete("a");
    world.jobs.set("c", { gb: 1, seconds: 5 });
    await pass(3_000);
    world.jobs.delete("c");
    await pass(9_000);
    expect(known.answer).toMatchObject({ start: true });
    world.jobs.set("b", { gb: 2, seconds: 5 });
    await pass(6_000);
    world.jobs.delete("b");
    await pass(9_000);
    expect(sizes.get("studio pnpm lint")! / GB).toBeCloseTo(8);
    expect(sizes.get("website pnpm lint")! / GB).toBeCloseTo(1);
  });

  it("serves the thread that asked first, also after its hold ran out", async () => {
    const { world, pass, room } = computer();
    await room.ask(thread("a"), "pnpm lint");
    world.jobs.set("a", { gb: 10, seconds: 5 });
    const first = watch(room.ask(thread("b"), "pnpm typecheck"));
    await pass(46_000);
    expect(first.answer).toMatchObject({ start: false });
    const second = watch(room.ask(thread("c"), "pnpm test"));
    await pass(1_000);
    const firstAgain = watch(room.ask(thread("b"), "pnpm typecheck"));
    world.jobs.set("a", { gb: 6, seconds: 60 });
    await pass(3_000);
    // 6 GB held: one more unseen job fits the 12 GB, and it goes to the thread that asked first.
    expect(firstAgain.answer).toMatchObject({ start: true });
    expect(second.answer).toBeNull();
  });

  it("halves the jobs' share on a pressed computer, and does not wait out a command that has run for long", async () => {
    const { world, pass, room } = computer();
    world.jobs.set("a", { gb: 5, seconds: 60 });
    world.state = "tight";
    const pressed = watch(room.ask(thread("b"), "pnpm test"));
    await pass(3_000);
    expect(pressed.answer).toBeNull();
    world.state = "normal";
    await pass(3_000);
    expect(pressed.answer).toMatchObject({ start: true });

    world.jobs.set("a", { gb: 11, seconds: 3600 });
    expect(await room.ask(thread("c"), "pnpm build")).toMatchObject({ start: true });
  });

  it("frees the room of a thread that was told to start and never showed a job", async () => {
    const { pass, room } = computer();
    for (const command of ["pnpm test", "pnpm lint", "pnpm typecheck"]) await room.ask(thread(command), command);
    const waiting = watch(room.ask(thread("d"), "pnpm build"));
    await pass(19_000);
    expect(waiting.answer).toBeNull();
    await pass(4_000);
    expect(waiting.answer).toMatchObject({ start: true });
  });
});
