import { randomUUID } from "node:crypto";
import { threads, type Db } from "@openorc/db";
import { THREAD_EXISTS, ownerRoute, type RpcMethod, type RpcRequest } from "@openorc/protocol";

/**
 * Threads whose start named their id, from the moment the start reaches the Mac until it ends. The window or phone that
 * made the id shows the thread from what it sent meanwhile, so its calls about the thread can come before the thread
 * does: they wait here, and find it as the start left it, its first turn under way, never missing or half made.
 */
export class PendingThreads {
  private readonly pending = new Map<string, Promise<void>>();

  /** Answers a call once the start of the thread it names has ended; a start that names its thread's id is one. */
  async hold<T>(request: RpcRequest, answer: () => Promise<T>): Promise<T> {
    const ended = this.expect(request);
    try {
      await this.until(request);
      return await answer();
    } finally {
      ended();
    }
  }

  private expect(request: RpcRequest): () => void {
    const id = request.method === "threads.start" ? (request.params as { id?: unknown } | undefined)?.id : undefined;
    if (typeof id !== "string" || this.pending.has(id)) return () => {};
    let end = () => {};
    this.pending.set(id, new Promise<void>((resolve) => (end = resolve)));
    return () => {
      this.pending.delete(id);
      end();
    };
  }

  private until(request: RpcRequest): Promise<void> | undefined {
    if (!this.pending.size) return undefined;
    const route = ownerRoute(request.method as RpcMethod);
    if (route?.by !== "owner" && route?.by !== "merge") return undefined;
    const id = route.thread?.((request.params ?? {}) as never);
    return typeof id === "string" ? this.pending.get(id) : undefined;
  }
}

/** The id a start's owner chose, unless a thread has it already, or a new one. */
export function newThreadId(db: Db, chosen: string | undefined): string {
  if (chosen && threads.get(db, chosen)) throw new Error(THREAD_EXISTS);
  return chosen ?? randomUUID();
}
