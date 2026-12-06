import type { ComputerEngine, ComputerEngineReply } from "@openorc/protocol";

/** Longer than main waits for the engine, so main's own answer arrives first. */
const REPLY_MS = 100_000;

const failed = (message: string): ComputerEngineReply => ({ ok: false, error: { code: "ENGINE", message } });

/** Private utility/main channel. The engine runs in main, where the desktop is, wherever the core runs. */
export class ComputerClient {
  private nextId = 0;
  private readonly pending = new Map<number, (reply: ComputerEngineReply) => void>();
  constructor(private readonly send: (message: unknown) => void) {}

  readonly run: ComputerEngine = (surface, call) => {
    const id = ++this.nextId;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => this.pending.get(id)?.(failed("The computer did not answer in time.")), REPLY_MS);
      this.pending.set(id, (reply) => {
        clearTimeout(timeout);
        this.pending.delete(id);
        resolve(reply);
      });
      try {
        this.send({ type: "computer.call", id, surface, call });
      } catch {
        this.pending.get(id)?.(failed("The computer is unavailable."));
      }
    });
  };

  receive(message: unknown): boolean {
    if (!message || typeof message !== "object") return false;
    const { type, id, reply } = message as { type?: unknown; id?: number; reply?: ComputerEngineReply };
    if (type !== "computer.result") return false;
    if (id !== undefined) this.pending.get(id)?.(reply ?? failed("The computer returned no answer."));
    return true;
  }
}
