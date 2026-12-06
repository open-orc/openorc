import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import readline from "node:readline";
import type { ComputerEngine, ComputerEngineReply } from "@openorc/protocol";

type Picture = NonNullable<ComputerEngineReply["image"]>;

export interface ComputerEngineOptions {
  /** The engine's program for this system. */
  binary: string;
  /** Where the engine keeps each conversation's refs and its record of what was done. */
  home: string;
  env?: NodeJS.ProcessEnv;
  /** Makes a capture small enough to send to a model. Without it the engine's own picture is passed on. */
  shrink?: (png: Buffer, scale: number) => Picture;
  /** How long a conversation's engine outlives its last call. */
  idleMs?: number;
}

const IDLE_MS = 5 * 60_000;
/** Longer than the engine's own longest wait, so a call that outlasts it means the process is stuck. */
const CALL_MS = 90_000;
const CONVERSATION = /^(thread|task):[A-Za-z0-9_-]+$/;

/** The engine's program for a system, in the folder its package keeps one per system in. */
export function engineBinary(bin: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  if (!["darwin", "linux", "win32"].includes(platform) || !["arm64", "x64"].includes(arch)) return null;
  const file = join(bin, `agent-desktop-${platform}-${arch}${platform === "win32" ? ".exe" : ""}`);
  return existsSync(file) ? file : null;
}

/** The engine needs to be told where its macOS helper is when the helper keeps its per-system name. */
export function engineEnvironment(binary: string, platform: NodeJS.Platform = process.platform, arch: string = process.arch): NodeJS.ProcessEnv {
  if (platform !== "darwin") return {};
  return { AGENT_DESKTOP_MACOS_HELPER_PATH: join(dirname(binary), `agent-desktop-macos-helper-darwin-${arch}`) };
}

/** The least a window's outline rises in alpha over the pixel before it. Real shadows rise by 8 a pixel at most, and outlines by 100 and more. */
const OUTLINE_STEP = 48;

/**
 * Where a window sits in a capture of it. The engine's picture has the window's shadow around it, which fades in from
 * clear until the window's outline, one sharp step up in alpha. The window starts after that step, see-through or not.
 * A side with no such step has no shadow. `bitmap` is four bytes a pixel, alpha last.
 */
export function windowFrame(bitmap: Uint8Array, width: number, height: number): { x: number; y: number; width: number; height: number } {
  const alpha = (x: number, y: number) => bitmap[(y * width + x) * 4 + 3]!;
  /** How many pixels of shadow and outline come before the window on a line read from the picture's edge. */
  const margin = (length: number, at: (index: number) => number): number => {
    if (at(0) > OUTLINE_STEP) return 0;
    for (let index = 1; index < length; index++) if (at(index) - at(index - 1) > OUTLINE_STEP) return index + 1;
    return 0;
  };
  const row = Math.floor(height / 2);
  const column = Math.floor(width / 2);
  const left = margin(width, (x) => alpha(x, row));
  const right = margin(width, (x) => alpha(width - 1 - x, row));
  const top = margin(height, (y) => alpha(column, y));
  const bottom = margin(height, (y) => alpha(column, height - 1 - y));
  if (left + right >= width || top + bottom >= height) return { x: 0, y: 0, width, height };
  return { x: left, y: top, width: width - left - right, height: height - top - bottom };
}

interface ToolContent {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

/** Why the engine's program did not start, where the system's own code says. */
const START_PROBLEMS: Record<string, string> = { ENOENT: "its program is missing", EACCES: "its program is not allowed to run" };

function startProblem(error: NodeJS.ErrnoException): Error {
  return new Error(`The computer engine could not start: ${START_PROBLEMS[error.code ?? ""] ?? error.message}.`);
}

/** An answer in which the engine refuses, kept whole so its code reaches whoever advises on it. */
class EngineRefusal extends Error {
  constructor(readonly error: NonNullable<ComputerEngineReply["error"]>) {
    super(error.message);
  }
}

/** One engine process, answering tool calls over its pipes one at a time. */
class EngineProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, { resolve(content: ToolContent[]): void; reject(error: Error): void }>();
  private nextId = 1;
  private queue: Promise<unknown>;
  /** Why it answers no more. The first reason stands: a program that never started also reports that it stopped. */
  private ended: Error | null = null;

  constructor(binary: string, flags: string[], env: NodeJS.ProcessEnv) {
    this.child = spawn(binary, [...flags, "mcp"], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.child.stderr.resume();
    this.child.on("error", (error) => this.fail(startProblem(error)));
    this.child.on("exit", () => this.fail(new Error("The computer engine stopped.")));
    this.child.stdin.on("error", () => undefined);
    readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on("line", (line) => this.receive(line));
    this.queue = this.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "openorc", version: "1" } }).then(() =>
      this.send({ method: "notifications/initialized", params: {} }),
    );
    this.queue.catch(() => undefined);
  }

  /** Runs one engine tool after the ones already waiting. */
  call(tool: string, args: Record<string, unknown>): Promise<ToolContent[]> {
    // A call that failed does not hold up the next one.
    const run = () => this.request("tools/call", { name: `desktop_${tool.replaceAll("-", "_")}`, arguments: args });
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  get closed(): boolean {
    return this.ended !== null;
  }

  close(): void {
    this.fail(new Error("The computer engine was closed."));
    this.child.kill();
  }

  private request(method: string, params: unknown): Promise<ToolContent[]> {
    if (this.ended) return Promise.reject(this.ended);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("The computer engine did not answer in time."));
        this.close();
      }, CALL_MS);
      this.pending.set(id, {
        resolve: (content) => (clearTimeout(timer), resolve(content)),
        reject: (error) => (clearTimeout(timer), reject(error)),
      });
      this.send({ id, method, params });
    });
  }

  private send(message: object): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private receive(line: string): void {
    let message: { id?: number; result?: { content?: ToolContent[] }; error?: { message?: string } };
    try {
      message = JSON.parse(line) as typeof message;
    } catch {
      return;
    }
    const waiting = typeof message.id === "number" ? this.pending.get(message.id) : undefined;
    if (!waiting) return;
    this.pending.delete(message.id!);
    if (message.error) waiting.reject(new Error(message.error.message ?? "The computer engine refused the call."));
    else waiting.resolve(message.result?.content ?? []);
  }

  private fail(error: Error): void {
    this.ended ??= error;
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
  }
}

/** What one conversation holds: its session in the engine, a quiet process in it, and one for real input once a step needs it. */
class Seat {
  real: EngineProcess | null = null;
  idle: ReturnType<typeof setTimeout> | null = null;
  /** Calls under way. A seat with one is in use however long ago its last call answered. */
  calls = 0;
  readonly ready: Promise<{ quiet: EngineProcess; session: string | null }>;
  private quiet: EngineProcess | null = null;
  private failed = false;

  constructor(open: () => Promise<{ quiet: EngineProcess; session: string | null }>) {
    this.ready = open().then((opened) => {
      this.quiet = opened.quiet;
      return opened;
    });
    this.ready.catch(() => {
      this.failed = true;
    });
  }

  /** False once its engine could not start or has stopped, so the next call starts another. */
  get usable(): boolean {
    return !this.failed && !this.quiet?.closed;
  }
}

function replyOf(content: ToolContent[]): { reply: ComputerEngineReply; png: string | null } {
  const text = content.find((part) => part.type === "text")?.text ?? "";
  const png = content.find((part) => part.type === "image")?.data ?? null;
  try {
    const envelope = JSON.parse(text) as { ok?: boolean; data?: unknown; error?: ComputerEngineReply["error"] };
    return { reply: envelope.ok ? { ok: true, data: envelope.data } : { ok: false, ...(envelope.error ? { error: envelope.error } : {}) }, png };
  } catch {
    return { reply: { ok: false, error: { code: "ENGINE", message: text.slice(0, 400) || "The computer engine gave no answer." } }, png };
  }
}

/**
 * The engine as main runs it: one process per conversation, started by its first call and ended after a quiet while.
 * Each conversation has its own session in the engine, so its refs are its own and its pointer shows on screen apart
 * from the others'.
 */
export class ComputerEngineHost {
  private readonly seats = new Map<string, Seat>();

  constructor(private readonly options: ComputerEngineOptions) {}

  /** The engine refuses a home other accounts on the computer can read: what it keeps there says what was on screen. */
  private prepareHome(): void {
    mkdirSync(this.options.home, { recursive: true, mode: 0o700 });
    chmodSync(this.options.home, 0o700);
  }

  readonly run: ComputerEngine = async (surface, call) => {
    const seat = this.seat(surface);
    this.hold(seat);
    try {
      const { quiet, session } = await seat.ready;
      const process = call.real ? this.realProcess(seat, session) : quiet;
      const { reply, png } = replyOf(await process.call(call.tool, call.args));
      return png && reply.ok ? { ...reply, image: this.picture(png, reply.data) } : reply;
    } catch (error) {
      if (error instanceof EngineRefusal) return { ok: false, error: error.error };
      return { ok: false, error: { code: "ENGINE", message: error instanceof Error ? error.message : String(error) } };
    } finally {
      this.release(surface, seat);
    }
  };

  close(): void {
    for (const surface of [...this.seats.keys()]) this.end(surface);
  }

  private get env(): NodeJS.ProcessEnv {
    return { ...process.env, ...this.options.env, AGENT_DESKTOP_HOME: this.options.home };
  }

  private process(flags: string[]): EngineProcess {
    return new EngineProcess(this.options.binary, flags, this.env);
  }

  private seat(surface: string): Seat {
    const known = this.seats.get(surface);
    if (known?.usable) return known;
    if (known) this.end(surface);
    this.prepareHome();
    const seat = new Seat(() => this.open(surface));
    this.seats.set(surface, seat);
    return seat;
  }

  /**
   * A conversation works in a session of its own: its refs are its own, and its pointer shows on screen. A process
   * joins a session only as it starts, so one starts the session and the conversation's own are started in it.
   */
  private async open(surface: string): Promise<{ quiet: EngineProcess; session: string | null }> {
    if (!CONVERSATION.test(surface)) return { quiet: this.process([]), session: null };
    const starter = this.process([]);
    try {
      // Sessions a crash left behind hold what was on screen then.
      await starter.call("session-gc", {}).catch(() => undefined);
      const started = replyOf(await starter.call("session-start", { cursor: true, name: surface, no_trace: true })).reply;
      const session = (started.data as { session_id?: string } | undefined)?.session_id;
      if (!session) throw started.error ? new EngineRefusal(started.error) : new Error("The computer engine could not start a session.");
      return { quiet: this.process(["--session", session]), session };
    } finally {
      starter.close();
    }
  }

  /** A second process, since the engine takes real input as a setting of the whole process. */
  private realProcess(seat: Seat, session: string | null): EngineProcess {
    if (!seat.real || seat.real.closed) seat.real = this.process([...(session ? ["--session", session] : []), "--headed"]);
    return seat.real;
  }

  private picture(png: string, data: unknown): Picture {
    const { scale_factor: scale, width, height } = (data ?? {}) as { scale_factor?: number; width?: number; height?: number };
    if (this.options.shrink) return this.options.shrink(Buffer.from(png, "base64"), scale ?? 1);
    return { data: png, mimeType: "image/png", ...(width && height ? { width, height } : {}) };
  }

  private hold(seat: Seat): void {
    seat.calls += 1;
    if (seat.idle) clearTimeout(seat.idle);
    seat.idle = null;
  }

  /** The quiet while starts once the last call under way has answered. A seat already replaced has nothing left to end. */
  private release(surface: string, seat: Seat): void {
    seat.calls -= 1;
    if (seat.calls > 0 || this.seats.get(surface) !== seat) return;
    seat.idle = setTimeout(() => this.end(surface), this.options.idleMs ?? IDLE_MS);
    seat.idle.unref?.();
  }

  private end(surface: string): void {
    const seat = this.seats.get(surface);
    if (!seat) return;
    this.seats.delete(surface);
    if (seat.idle) clearTimeout(seat.idle);
    void seat.ready
      .then(async ({ quiet, session }) => {
        quiet.close();
        if (session) await this.forget(session);
      })
      .catch(() => undefined)
      .finally(() => seat.real?.close());
  }

  /** Ends a session and removes what it kept: its pointer on screen, and its record of the windows it read. */
  private async forget(session: string): Promise<void> {
    const closer = this.process([]);
    try {
      await closer.call("session-end", { id: session });
      await closer.call("session-gc", { ended: true });
    } finally {
      closer.close();
    }
  }
}
