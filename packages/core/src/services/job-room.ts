import type { MachineLoadReading, MemoryState, ThreadCost } from "./machine-load.js";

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
/** And while a job told to start has yet to show, so that a job of a second or two is still caught and measured. */
const WATCH_MS = 1_000;
/** A thread told to start has this long to show its job before its room goes to another. */
const SHOW_MS = 20_000;
/** A job out of sight for less than this is between two of its steps, not over. */
const GONE_MS = 5_000;
/** A thread told there is no room yet keeps its place this long without asking again. */
const PLACE_MS = 120_000;
/** A command running this long is a server or a watcher: part of the computer's state, nothing to wait out. */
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

/** A job a thread was told to start: its room is kept until the job has shown and ended. */
interface Turn {
  job: string;
  needBytes: number;
  at: number;
  /** The most its job has held, and when it was last in sight, once it has shown. */
  shown: { peakBytes: number; at: number } | null;
}

interface Waiter {
  threadId: string;
  job: string;
  asked: number;
  answer(answer: RoomAnswer): void;
  fail(error: unknown): void;
}

/** A command as its job is remembered: without the settings and folder changes before it, or what its output goes into. */
export function jobCommand(command: string): string {
  const last = command.split(/&&|;/).at(-1) ?? command;
  return (last.split(/\s[|>]|\s\d>/)[0] ?? last)
    .trim()
    .replace(/^(?:\w+=\S+\s+)+/, "")
    .replace(/\s+/g, " ");
}

/** What a thread's heavy commands hold, leaving out the ones that have run so long they are servers or watchers. */
const jobBytes = (cost: ThreadCost | undefined): number => (cost?.jobs ?? []).reduce((sum, job) => sum + (job.runningSeconds < LASTING_SECONDS ? job.memoryBytes : 0), 0);

/**
 * Says when a thread's heavy job may start, so the threads of one computer do not fill its memory together. Each job is
 * counted at what its command held the last time it ran in its project, and the jobs running and about to start may hold
 * a share of the computer's memory between them. A thread nobody else stands before starts at once, whatever the memory:
 * waiting would bring it no room.
 */
export class JobRoom {
  private readonly turns = new Map<string, Turn>();
  /** By thread: when it first asked for the room it still waits for. */
  private readonly places = new Map<string, number>();
  /** Jobs whose first run never showed: too short or too light to measure, so not worth taking turns for. */
  private readonly unseen = new Set<string>();
  private waiters: Waiter[] = [];
  private looking = false;
  private nudge: () => void = () => undefined;

  constructor(
    private readonly read: () => Promise<MachineLoadReading>,
    private readonly sizes: JobSizes = new Map<string, number>(),
    private readonly clock: RoomClock = wallClock,
  ) {}

  /** Answers when the thread may start `command`: at once with room, else when room comes or the hold runs out. */
  ask({ id: threadId, projectId }: { id: string; projectId: string }, command: string): Promise<RoomAnswer> {
    const asked = this.clock.now();
    if (!this.places.has(threadId)) this.places.set(threadId, asked);
    const job = `${projectId} ${jobCommand(command)}`;
    const answer = new Promise<RoomAnswer>((resolve, reject) => this.waiters.push({ threadId, job, asked, answer: resolve, fail: reject }));
    if (this.looking) this.nudge();
    else void this.look();
    return answer;
  }

  /** Reads the computer for as long as a thread waits or a started job is yet to end, giving room as it comes. */
  private async look(): Promise<void> {
    this.looking = true;
    try {
      while (this.waiters.length || this.turns.size) {
        const reading = await this.read();
        this.follow(reading);
        this.answer(reading);
        if (this.waiters.length || this.turns.size) await this.rest();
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
    const unshown = [...this.turns.values()].some((turn) => !turn.shown);
    return Promise.race([this.clock.sleep(unshown ? WATCH_MS : LOOK_MS), asked]);
  }

  /** A turn ends with its job, whose size is then remembered, or unused when no job shows in time. */
  private follow({ threads }: MachineLoadReading): void {
    const now = this.clock.now();
    for (const [threadId, turn] of this.turns) {
      const bytes = jobBytes(threads.get(threadId));
      if (bytes > 0) turn.shown = { peakBytes: Math.max(turn.shown?.peakBytes ?? 0, bytes), at: now };
      else if (turn.shown && now - turn.shown.at >= GONE_MS) {
        this.sizes.set(turn.job, Math.max(turn.shown.peakBytes, (this.sizes.get(turn.job) ?? 0) * SHRINK));
        this.turns.delete(threadId);
      } else if (!turn.shown && now - turn.at > SHOW_MS) {
        this.unseen.add(turn.job);
        this.turns.delete(threadId);
      }
    }
    const waiting = new Set(this.waiters.map((waiter) => waiter.threadId));
    for (const [threadId, since] of this.places) if (!waiting.has(threadId) && now - since > PLACE_MS) this.places.delete(threadId);
  }

  /** Gives room in the order threads first asked, and tells whoever has waited a whole hold that there is none yet. */
  private answer(reading: MachineLoadReading): void {
    const now = this.clock.now();
    const place = (waiter: Waiter) => this.places.get(waiter.threadId) ?? waiter.asked;
    for (const waiter of this.waiters.splice(0).sort((a, b) => place(a) - place(b))) {
      const needBytes = this.sizes.get(waiter.job) ?? UNSEEN_BYTES;
      const waitedMs = now - waiter.asked;
      if (!this.beingMeasured(waiter) && this.hasRoom(reading, waiter.threadId, needBytes)) {
        this.turns.set(waiter.threadId, { job: waiter.job, needBytes, at: now, shown: null });
        this.places.delete(waiter.threadId);
        waiter.answer({ start: true, waitedMs, reading });
      } else if (waitedMs >= HOLD_MS) waiter.answer({ start: false, waitedMs, reading });
      else this.waiters.push(waiter);
    }
  }

  /** A job nobody has measured runs one at a time: its first run tells what the rest of its kind may start beside. */
  private beingMeasured({ threadId, job }: Waiter): boolean {
    return this.sizes.get(job) === undefined && !this.unseen.has(job) && [...this.turns].some(([id, turn]) => id !== threadId && turn.job === job);
  }

  /** There is room when no other thread holds a job or a turn, and else when theirs and this one fit the jobs' share. */
  private hasRoom({ memory, threads }: MachineLoadReading, threadId: string, needBytes: number): boolean {
    let heldBytes = 0;
    for (const id of new Set([...threads.keys(), ...this.turns.keys()])) {
      if (id !== threadId) heldBytes += Math.max(jobBytes(threads.get(id)), this.turns.get(id)?.needBytes ?? 0);
    }
    return heldBytes === 0 || heldBytes + needBytes <= memory.totalBytes * JOBS_SHARE * SHARE_LEFT[memory.state];
  }
}
