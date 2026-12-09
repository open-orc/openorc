import { JOB_CPU_PERCENT, JOB_MEMORY_BYTES, type MachineLoadReading, type MemoryState, type RunningCommand, type ThreadCost } from "./machine-load.js";

/** The share of the computer's memory its threads' heavy jobs may hold together. Past it the rest of the computer pays in swap. */
const JOBS_SHARE = 1 / 3;
/** A pressed computer leaves the jobs half of that, and one nearly out none: then one job runs at a time. */
const SHARE_LEFT: Record<MemoryState, number> = { normal: 1, tight: 0.5, critical: 0 };
/** What a job is taken to need until one of its kind has run to its end on this computer. */
const UNSEEN_BYTES = 4 * 1024 ** 3;
/** How long one question waits for room. It stays under the shortest limit an agent sets on a tool call, a minute. */
const HOLD_MS = 45_000;
/** How often the computer is read while a thread waits or a started job is followed. */
const LOOK_MS = 2_500;
/** And while a thread told to start has yet to start its job, so that a job of a second or two is still caught and measured. */
const WATCH_MS = 1_000;
/** A thread told to start has this long to start its job, and a command it starts this long to show its weight, before the room goes to another. */
const SHOW_MS = 20_000;
/** A thread told there is no room yet keeps its place this long without asking again. */
const PLACE_MS = 120_000;
/**
 * A command running this long is a server or a watcher: part of the computer's state, nothing to wait out. One that
 * was asked room for is a long job while it works, and counts until it ends or comes to rest.
 */
const LASTING_SECONDS = 600;
/** A job that ran smaller than remembered lowers its size by this much at most, so one run cut short does not pass for the job. */
const SHRINK = 0.8;

export interface RoomClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const wallClock: RoomClock = { now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()) };

/** What each job held when it last ran, by the project and command it is remembered under. */
export interface JobSizes {
  get(job: string): number | undefined;
  set(job: string, bytes: number): void;
}

export interface RoomAnswer {
  /** Whether the thread may start its job now. */
  start: boolean;
  waitedMs: number;
  /** The computer as it stood at the answer. */
  reading: MachineLoadReading;
}

/** A job a thread was told to start: its room is kept until the job ends, or until it is clear none was started. */
interface Turn {
  threadId: string;
  job: string;
  needBytes: number;
  at: number;
  /** The steps of the command it was asked for, by which a command its thread starts is known for the job. */
  steps: string[];
  /** The command taken for its job, once its thread has started it. */
  pid: number | null;
  /** The most its job has held. */
  peakBytes: number;
}

/** A thread's place in the line: when it first asked for the room it still waits for, and when it was last told there is none. */
interface Place {
  since: number;
  refusedAt: number | null;
}

interface Waiter {
  threadId: string;
  job: string;
  steps: string[];
  asked: number;
  /** Whether its thread still waits for the answer. */
  waits(): boolean;
  answer(answer: RoomAnswer): void;
  fail(error: unknown): void;
}

/** Steps of a command that hold nothing themselves: a folder change, a setting, a word printed, a word of the shell on a line of its own. */
const LIGHT_STEP = /^(?:cd|pushd|popd|export|source|echo|true)\b|^\.\s|^\w+=\S*$|^(?:do|done|then|else|fi|esac)$/;
/** Settings before a command, quoted or not: `NODE_OPTIONS="--a --b" CI=1`. */
const SETTINGS = /^(?:\w+=(?:"[^"]*"|'[^']*'|\S*)\s+)+/;

/** One step of a command as it is remembered: without the brackets and settings around it, or what its output goes into. */
function jobStep(step: string): string {
  const bare = step.replace(/^[\s(]+|[\s)]+$/g, "").replace(SETTINGS, "");
  return (bare.split(/\s(?:[|>]|\d>|&>)/)[0] ?? "").trim().replace(/\s+/g, " ");
}

/**
 * The steps of a command that do work, without the folder changes and settings around them or what their output goes into.
 * A line that ends in a backslash goes on in the next, and a step without a letter or a digit of any script in it, as a closing brace is, names no command.
 */
function jobSteps(command: string): string[] {
  const steps = command
    .replace(/\\\r?\n/g, " ")
    .split(/&&|\|\||;|\n/)
    .map(jobStep)
    .filter((step) => /[\p{L}\p{N}_]/u.test(step) && !LIGHT_STEP.test(step));
  return steps.length ? steps : [command.trim()];
}

/** A command as its job is remembered: every step that does work. A chain is one job, since its steps are started as one. */
export function jobCommand(command: string): string {
  return jobSteps(command).join(" && ");
}

/**
 * A command line as its words read, whatever quotes a shell needed around them. ps prints a line break or a tab inside
 * one as `\012` or `\011`: each is the space between two words that it was.
 */
const words = (line: string): string =>
  line
    .replace(/\\01[12]/g, " ")
    .replace(/['"\\]/g, "")
    .replace(/\s+/g, " ");

/** A text as a pattern that finds it as it stands. */
const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether a command an agent started runs one of `steps`: the shell it runs through holds the step as it was asked
 * for, in whole words, so `pnpm build` is not found in `pnpm build:icons`.
 */
function runs(command: RunningCommand, steps: string[]): boolean {
  const line = words(command.line);
  return steps.some((step) => new RegExp(`(?<![\\w-])${literal(words(step))}(?![\\w:-])`).test(line));
}

const heavy = (command: RunningCommand): boolean => command.memoryBytes >= JOB_MEMORY_BYTES;

const heaviest = (commands: RunningCommand[]): RunningCommand | undefined =>
  commands.reduce<RunningCommand | undefined>((most, command) => (most && most.memoryBytes >= command.memoryBytes ? most : command), undefined);

/**
 * Says when a thread's heavy job may start, so the threads of one computer do not fill its memory together. Each job is
 * counted at what its command held the last time it ran in its project, and the jobs running and about to start may hold
 * a share of the computer's memory between them. A job nothing else stands before starts at once, whatever the memory:
 * waiting would bring it no room.
 */
export class JobRoom {
  private turns: Turn[] = [];
  private readonly places = new Map<string, Place>();
  private waiters: Waiter[] = [];
  /** Whether this computer's processes have ever been read. Where they never were there is nothing to take turns on. */
  private sees = false;
  private looking = false;
  private nudge: () => void = () => undefined;

  constructor(
    private readonly read: () => Promise<MachineLoadReading>,
    private readonly sizes: JobSizes = new Map<string, number>(),
    private readonly clock: RoomClock = wallClock,
  ) {}

  /**
   * Answers when the thread may start `command`: at once with room, else when room comes or the hold runs out. A
   * thread that no longer `waits`, as one stopped by its person, is given none: its question fails.
   */
  ask({ id: threadId, projectId }: { id: string; projectId: string }, command: string, waits: () => boolean = () => true): Promise<RoomAnswer> {
    const asked = this.clock.now();
    if (!this.places.has(threadId)) this.places.set(threadId, { since: asked, refusedAt: null });
    const steps = jobSteps(command);
    const job = `${projectId} ${steps.join(" && ")}`;
    const answer = new Promise<RoomAnswer>((resolve, reject) => this.waiters.push({ threadId, job, steps, asked, waits, answer: resolve, fail: reject }));
    if (this.looking) this.nudge();
    else void this.look();
    return answer;
  }

  /** Reads the computer for as long as a thread waits or a started job is yet to end, giving room as it comes. */
  private async look(): Promise<void> {
    this.looking = true;
    try {
      while (this.waiters.length || this.turns.length) {
        const reading = await this.read();
        // A read that could not see the processes ends no turn and gives no room: nothing is known to have changed.
        if (reading.threads) this.follow(reading.threads);
        this.sees ||= reading.threads !== null;
        this.answer(reading);
        if (this.waiters.length || this.turns.length) await this.rest();
      }
    } catch (error) {
      for (const waiter of this.waiters.splice(0)) waiter.fail(error);
    } finally {
      this.looking = false;
    }
  }

  /** Until the next look is due, or a new question arrives. */
  private rest(): Promise<void> {
    const asked = new Promise<void>((resolve) => (this.nudge = resolve));
    const unstarted = this.turns.some((turn) => turn.pid === null);
    return Promise.race([this.clock.sleep(unstarted ? WATCH_MS : LOOK_MS), asked]);
  }

  /** Each turn takes its job and ends with it, and a place nobody came back for is given up. */
  private follow(threads: Map<string, ThreadCost>): void {
    const now = this.clock.now();
    for (const turn of [...this.turns]) {
      const commands = threads.get(turn.threadId)?.commands ?? [];
      if (turn.pid === null) this.watch(turn, commands, now);
      else this.measure(turn, commands);
    }
    const waiting = new Set(this.waiters.map((waiter) => waiter.threadId));
    for (const [threadId, { since, refusedAt }] of this.places) if (!waiting.has(threadId) && now - (refusedAt ?? since) > PLACE_MS) this.places.delete(threadId);
  }

  /**
   * A turn's job is the command its thread started after it that runs what was asked for, however light it starts.
   * Where none says so, as when the thread words its command another way, it is the heaviest one, once that holds
   * enough to tell it from the helpers an agent starts around its work, and unless it is worded as another job the
   * thread was told to start. With none in time the turn ends and nothing is remembered: nothing seen is known to be
   * the job.
   */
  private watch(turn: Turn, commands: RunningCommand[], now: number): void {
    const age = now - turn.at;
    const taken = new Set(this.turns.map((each) => each.pid));
    // ps tells a command's age in whole seconds, so one is only known to have started after the turn a second on.
    const started = commands.filter((command) => (command.runningSeconds + 1) * 1000 <= age && !taken.has(command.pid));
    const others = this.turns.filter((each) => each !== turn && each.pid === null && each.threadId === turn.threadId);
    const anothers = (command: RunningCommand) => others.some((each) => runs(command, each.steps));
    const job = started.find((command) => runs(command, turn.steps)) ?? heaviest(started.filter((command) => heavy(command) && !anothers(command)));
    if (job) {
      turn.pid = job.pid;
      turn.peakBytes = job.memoryBytes;
    } else if (age > SHOW_MS && started.every((command) => command.runningSeconds * 1000 >= SHOW_MS)) this.end(turn);
  }

  /** A turn ends with its job, whose size is then remembered. A job at rest after running long is a server: its turn ends as if it had. */
  private measure(turn: Turn, commands: RunningCommand[]): void {
    const job = commands.find(({ pid }) => pid === turn.pid);
    const server = job !== undefined && job.runningSeconds >= LASTING_SECONDS && job.cpuPercent < JOB_CPU_PERCENT;
    if (job && !server) turn.peakBytes = Math.max(turn.peakBytes, job.memoryBytes);
    else {
      this.sizes.set(turn.job, Math.max(turn.peakBytes, (this.sizes.get(turn.job) ?? 0) * SHRINK));
      this.end(turn);
    }
  }

  private end(turn: Turn): void {
    this.turns = this.turns.filter((each) => each !== turn);
  }

  /**
   * Gives room in the order threads first asked, and tells whoever has waited a whole hold that there is none yet. A
   * job already told so once is not passed again: those behind it wait until it has started. On a computer whose
   * processes were never read every job starts: nothing can be told against it.
   */
  private answer(reading: MachineLoadReading): void {
    const now = this.clock.now();
    const since = (waiter: Waiter) => this.places.get(waiter.threadId)?.since ?? waiter.asked;
    let open = reading.threads !== null;
    for (const waiter of this.waiters.splice(0).sort((a, b) => since(a) - since(b))) {
      if (!waiter.waits()) {
        waiter.fail(new Error("The call was given up before there was room."));
        continue;
      }
      const needBytes = this.sizes.get(waiter.job) ?? UNSEEN_BYTES;
      const waitedMs = now - waiter.asked;
      const fits = reading.threads !== null && this.hasRoom(reading.memory, reading.threads, waiter.threadId, needBytes);
      if (!this.sees || (open && fits && !this.beingMeasured(waiter.job))) {
        if (this.sees) this.turns.push({ threadId: waiter.threadId, job: waiter.job, steps: waiter.steps, needBytes, at: now, pid: null, peakBytes: 0 });
        this.places.delete(waiter.threadId);
        waiter.answer({ start: true, waitedMs, reading });
        continue;
      }
      const place = this.places.get(waiter.threadId);
      if (!fits && place?.refusedAt != null) open = false;
      if (waitedMs < HOLD_MS) this.waiters.push(waiter);
      else {
        if (place) place.refusedAt = now;
        waiter.answer({ start: false, waitedMs, reading });
      }
    }
  }

  /** A job nobody has measured runs one at a time: its first run tells what the rest of its kind may start beside. */
  private beingMeasured(job: string): boolean {
    return this.sizes.get(job) === undefined && this.turns.some((turn) => turn.job === job);
  }

  /**
   * There is room when nothing is held that the job would start beside, and else when that and the job fit the jobs'
   * share. Held are the turns, the asking thread's own among them, each at the larger of what its job needs and holds,
   * and the heavy commands other threads started without asking, until they have run long enough to be servers. What
   * the asking thread started without asking is its own to weigh: waiting would not end it.
   */
  private hasRoom(memory: MachineLoadReading["memory"], threads: Map<string, ThreadCost>, threadId: string, needBytes: number): boolean {
    const asked = new Set(this.turns.map((turn) => turn.pid));
    let heldBytes = 0;
    for (const turn of this.turns) {
      const job = threads.get(turn.threadId)?.commands.find((command) => command.pid === turn.pid);
      heldBytes += Math.max(turn.needBytes, job?.memoryBytes ?? 0);
    }
    for (const [id, cost] of threads) {
      if (id === threadId) continue;
      for (const job of cost.jobs) if (!asked.has(job.pid) && job.runningSeconds < LASTING_SECONDS) heldBytes += job.memoryBytes;
    }
    return heldBytes === 0 || heldBytes + needBytes <= memory.totalBytes * JOBS_SHARE * SHARE_LEFT[memory.state];
  }
}
