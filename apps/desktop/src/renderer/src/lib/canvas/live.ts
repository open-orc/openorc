import { useEffect, useMemo, useSyncExternalStore } from "react";
import { DocStore, Outbox, UndoHistory, newId, type Change } from "@openorc/canvas";
import type { CanvasNode, CanvasOp } from "@openorc/protocol";
import { core, type CanvasChangePush } from "../rpc";

export type LiveState = { phase: "loading" } | { phase: "ready"; store: DocStore } | { phase: "failed"; message: string };

/** How long a canvas no tab shows stays held, so coming back to it keeps its undo history. */
const IDLE_MS = 10 * 60_000;

/**
 * One canvas as this window holds it: its layers, this window's edits on their way to the core, and the person's undo
 * history. Edits apply here at once and go to the core, which applies everyone's in one order and echoes each back.
 * Every editor of the canvas in this window shares it.
 */
export class LiveCanvas {
  readonly history = new UndoHistory();
  private outbox = new Outbox();
  /** Names this window's edits, so their echoes are told from everyone else's. A new one each load. */
  private client = newId();
  /** How many ops each edit on its way sent, to tell when the core refused some of them. */
  private readonly sent = new Map<number, number>();
  private current: LiveState = { phase: "loading" };
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  users = 0;
  idle: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly canvasId: string) {
    this.load();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): LiveState => this.current;

  get store(): DocStore | null {
    return this.current.phase === "ready" ? this.current.store : null;
  }

  /** Reads the canvas from the core. Read again, the layers already drawn become what the core holds, and edits still on their way are given up. */
  load(): void {
    const generation = ++this.generation;
    this.client = newId();
    this.outbox = new Outbox();
    this.sent.clear();
    core.call("canvas.open", { canvasId: this.canvasId }).then(
      (document) => {
        if (generation === this.generation) this.loaded(document.nodes);
      },
      (error: unknown) => {
        if (generation === this.generation) this.set({ phase: "failed", message: error instanceof Error ? error.message : String(error) });
      },
    );
  }

  /** Applies ops as this window's edit and sends what took effect to the core. Null while the canvas is not drawn. */
  edit(ops: readonly CanvasOp[]): Change | null {
    const store = this.store;
    if (!store) return null;
    const change = store.apply(ops, "local");
    if (!change.ops.length) return change;
    const sent = [...change.ops];
    const seq = this.outbox.sent(sent);
    this.sent.set(seq, sent.length);
    core.call("canvas.apply", { canvasId: this.canvasId, client: this.client, seq, ops: sent }).catch(() => this.load());
    return change;
  }

  /** An edit the core applied: this window's own coming back, or anyone else's. */
  receive(push: CanvasChangePush): void {
    const store = this.store;
    if (!store) return;
    if (push.client !== this.client || push.seq === null) {
      store.apply(this.outbox.unshadowed(push.ops), "remote");
      return;
    }
    const count = this.sent.get(push.seq);
    for (const seq of this.sent.keys()) if (seq <= push.seq) this.sent.delete(seq);
    store.apply(this.outbox.echoed(push.seq, push.ops), "echo");
    // The core left some of it out, such as a layer whose frame someone removed meanwhile: what it holds is read again.
    if (count !== undefined && push.ops.length < count) this.load();
  }

  private loaded(nodes: readonly CanvasNode[]): void {
    const store = this.store;
    if (!store) return this.set({ phase: "ready", store: new DocStore(this.canvasId, nodes) });
    const kept = new Set(nodes.map((node) => node.id));
    const gone: CanvasOp[] = [...store.all()].filter((node) => !kept.has(node.id)).map((node) => ({ op: "remove", id: node.id }));
    store.apply([...gone, ...nodes.map((node): CanvasOp => ({ op: "put", node }))], "remote");
  }

  private set(state: LiveState): void {
    this.current = state;
    this.listeners.forEach((listener) => listener());
  }
}

const held = new Map<string, LiveCanvas>();

function letGoLater(live: LiveCanvas): void {
  if (live.idle) clearTimeout(live.idle);
  live.idle = setTimeout(() => {
    if (live.users === 0 && held.get(live.canvasId) === live) held.delete(live.canvasId);
  }, IDLE_MS);
}

/** The window's copy of a canvas, read from the core the first time it is asked for, or again after it failed. */
function canvasFor(canvasId: string): LiveCanvas {
  const existing = held.get(canvasId);
  if (existing?.getState().phase === "failed") existing.load();
  if (existing) return existing;
  const live = new LiveCanvas(canvasId);
  held.set(canvasId, live);
  letGoLater(live);
  return live;
}

core.onCanvasChange((push) => held.get(push.canvasId)?.receive(push));
// A core that started again may have missed edits, and has forgotten the ones on their way.
core.onPush((push) => {
  if (push.type === "session" && push.resumed) for (const live of held.values()) live.load();
});

/** A canvas this view draws, held while it is mounted, and its state. */
export function useLiveCanvas(canvasId: string): { live: LiveCanvas; state: LiveState } {
  const live = useMemo(() => canvasFor(canvasId), [canvasId]);
  useEffect(() => {
    if (live.idle) clearTimeout(live.idle);
    live.idle = null;
    live.users += 1;
    return () => {
      live.users -= 1;
      if (live.users === 0) letGoLater(live);
    };
  }, [live]);
  const state = useSyncExternalStore(live.subscribe, live.getState);
  return { live, state };
}
