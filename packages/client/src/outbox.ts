import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { QueuedMessage } from "@openorc/protocol";
import { messageBody, planSubmit, type OutgoingMessage, type SubmitPlan, type SubmitRequest } from "./conversation-submit.js";
import { workTurns } from "./work-transcript.js";
import { emptyRun, type Block, type RunTranscript } from "./transcript.js";

/**
 * A message on its way from this device. It shows as sent the moment it is sent, under the id the Mac records it with,
 * so the recorded copy takes its place with nothing on screen changing. `D` is what the composer held for it.
 */
export interface Outgoing<D> {
  id: string;
  /** The message as the conversation records it. */
  text: string;
  attachments: string[];
  at: number;
  /** In the conversation, or in the queue over the composer while a turn runs. */
  place: "conversation" | "queue";
  /** The queue's entries when it was queued; the entry it becomes is a new one. */
  queuedBefore: readonly string[];
  /** As it was sent, for Retry: into the running turn or not, its words and files, the prepared task it carries. */
  now: boolean;
  message: OutgoingMessage;
  task: SubmitRequest["task"];
  /** What the composer held, which Edit gives back to it. */
  draft: D;
  /** Why it did not go. It stays, with Retry, until it goes or is taken back into the composer. */
  error?: string;
  /** When it did not go, which is where it stays in the conversation. */
  failedAt?: number;
  /** When the Mac took it. */
  landedAt?: number;
}

/** What Retry and Edit on a message that did not go do, served by the conversation's composer while it is open. */
interface OutboxActions {
  retry(id: string): void;
  edit(id: string): void;
}

export interface Outbox<D> {
  read(key: string): readonly Outgoing<D>[];
  subscribe(key: string, listener: () => void): () => void;
  add(key: string, message: Outgoing<D>): void;
  change(key: string, id: string, change: (message: Outgoing<D>) => Outgoing<D>): void;
  remove(key: string, id: string): void;
  forget(matches: (key: string) => boolean): void;
  recover(key: string, id: string, action: (message: Outgoing<D>) => void | Promise<void>): void;
  serve(key: string, actions: OutboxActions): () => void;
  retry(key: string, id: string): void;
  edit(key: string, id: string): void;
}

/** Where an app keeps the messages that did not go, by conversation, so they are still there after it closes. */
export interface OutboxStore<D> {
  read(key: string): readonly Outgoing<D>[];
  put(key: string, message: Outgoing<D>): void;
  remove(key: string, id: string): void;
  subscribe?(key: string, change: () => void): () => void;
  /** Desktop windows share recovery actions as well as storage. Closing a window releases its lock. */
  exclusive?(key: string, id: string, action: () => Promise<void>): void;
}

const NONE: readonly never[] = [];

export function createOutbox<D>(store?: OutboxStore<D>): Outbox<D> {
  const lists = new Map<string, readonly Outgoing<D>[]>();
  const listeners = new Map<string, Set<() => void>>();
  const retrying = new WeakSet<Outgoing<D>>();
  const memoryOnly = new WeakSet<Outgoing<D>>();
  const notify = (key: string) => listeners.get(key)?.forEach((listener) => listener());
  const read = (key: string) => {
    if (!lists.has(key)) lists.set(key, store?.read(key) ?? NONE);
    return lists.get(key) ?? NONE;
  };
  const keep = (key: string, message: Outgoing<D>) => {
    try {
      store?.put(key, message);
      return message;
    } catch {
      const local = { ...message, error: message.error + " This device couldn’t save the message for recovery." };
      memoryOnly.add(local);
      return local;
    }
  };
  const refresh = (key: string) => {
    if (!store) return;
    const pending = read(key).filter((message) => message.error === undefined || memoryOnly.has(message));
    const ids = new Set(pending.map((message) => message.id));
    const kept = store.read(key).filter((message) => !ids.has(message.id));
    lists.set(
      key,
      [...pending, ...kept].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)),
    );
    notify(key);
  };
  const remove = (key: string, id: string) => {
    const remaining = read(key).filter((message) => message.id !== id);
    store?.remove(key, id);
    lists.set(key, remaining);
    notify(key);
  };
  return {
    read,
    subscribe(key, listener) {
      const group = listeners.get(key) ?? new Set();
      group.add(listener);
      listeners.set(key, group);
      const stop = store?.subscribe?.(key, () => refresh(key));
      if (stop) refresh(key);
      return () => {
        stop?.();
        group.delete(listener);
        if (!group.size) listeners.delete(key);
      };
    },
    add(key, message) {
      lists.set(key, [...read(key).filter((each) => each.id !== message.id), message.error !== undefined ? keep(key, message) : message]);
      notify(key);
    },
    change(key, id, change) {
      const list = read(key);
      const previous = list.find((each) => each.id === id);
      if (!previous) return;
      let next = change(previous);
      // Another window may have reconciled this Retry with history while the transport was still pending.
      if (retrying.has(previous) && next.error !== undefined && store && !memoryOnly.has(previous) && !store.read(key).some((row) => row.id === id)) {
        remove(key, id);
        return;
      }
      if (previous.error !== undefined && next.error === undefined && next.landedAt === undefined) {
        retrying.add(next);
        if (memoryOnly.has(previous)) memoryOnly.add(next);
      }
      if (next.error !== undefined) next = keep(key, next);
      else if (next.landedAt !== undefined) store?.remove(key, id);
      lists.set(
        key,
        list.map((each) => (each === previous ? next : each)),
      );
      notify(key);
    },
    remove,
    forget(matches) {
      for (const key of lists.keys()) {
        if (!matches(key)) continue;
        lists.delete(key);
        notify(key);
      }
    },
    ...composerActions(store, (key, id) => {
      if (store?.subscribe) refresh(key);
      return read(key).find((each) => each.id === id);
    }),
  };
}

/** Recovery is served by the newest mounted composer for the scope. Check ownership again once the window holds the lock. */
function composerActions<D>(store: OutboxStore<D> | undefined, find: (key: string, id: string) => Outgoing<D> | undefined): Pick<Outbox<D>, "recover" | "serve" | "edit" | "retry"> {
  const served = new Map<string, OutboxActions[]>();
  return {
    recover(key, id, action) {
      const owner = served.get(key)?.at(-1);
      const take = async () => {
        if (!owner || !served.get(key)?.includes(owner)) return;
        const message = find(key, id);
        if (message?.error !== undefined) await action(message);
      };
      if (store?.exclusive) store.exclusive(key, id, take);
      else void take();
    },
    serve(key, actions) {
      served.set(key, [...(served.get(key) ?? []), actions]);
      return () => {
        const rest = (served.get(key) ?? []).filter((each) => each !== actions);
        if (rest.length) served.set(key, rest);
        else served.delete(key);
      };
    },
    retry: (key, id) => served.get(key)?.at(-1)?.retry(id),
    edit: (key, id) => served.get(key)?.at(-1)?.edit(id),
  };
}

/** A conversation's messages on their way, as they change. */
export function useOutgoing<D>(outbox: Outbox<D>, key: string, recorded?: RunTranscript | null): readonly Outgoing<D>[] {
  const subscribe = useCallback((listener: () => void) => outbox.subscribe(key, listener), [outbox, key]);
  const outgoing = useSyncExternalStore(subscribe, () => outbox.read(key));
  useEffect(() => {
    for (const message of outgoing) {
      if (recorded?.blocks.some((block) => block.id === message.id)) outbox.remove(key, message.id);
    }
  }, [outbox, key, recorded, outgoing]);
  return outgoing;
}

/**
 * The conversation as recorded, with this device's messages that are not in it yet: one on its way after everything,
 * one that did not go where it failed, so the turn that runs stays the last. A recorded copy wins.
 */
export function withOutgoing(run: RunTranscript | null, outgoing: readonly Outgoing<unknown>[]): RunTranscript | null {
  const shown = outgoing.filter((message) => message.place === "conversation");
  if (!shown.length) return run;
  const recorded = new Set(run?.blocks.map((block) => block.id));
  const waiting = shown.filter((message) => !recorded.has(message.id));
  if (!waiting.length) return run;
  const base = run ?? emptyRun("pending");
  const blocks = [...base.blocks];
  const turns = waiting.some((message) => message.error !== undefined) ? workTurns(base.blocks) : [];
  function place(message: Outgoing<unknown>) {
    if (message.error === undefined) return blocks.length;
    const next = turns.find((turn, index) => {
      const first = turn.blocks[0];
      // Recorded steers can start a display group within the same provider turn.
      return first && (!first.turnKey || first.turnKey !== turns[index - 1]?.blocks[0]?.turnKey) && (first.at ?? 0) > (message.failedAt ?? message.at);
    });
    return next ? blocks.indexOf(next.blocks[0]!) : blocks.length;
  }
  const placed = waiting
    .map((message) => ({
      before: place(message),
      block: {
        id: message.id,
        kind: "message",
        role: "user",
        text: message.text,
        streaming: false,
        at: message.at,
        pending: true,
        ...(message.error !== undefined && { failed: message.error }),
        ...(message.attachments.length && { attachments: message.attachments }),
      } satisfies Block,
    }))
    .sort((a, b) => a.before - b.before);
  // From the last place to the first, so each place still counts what is recorded before it.
  for (const { before, block } of placed.reverse()) blocks.splice(before, 0, block);
  return { ...base, blocks, blockIndex: new Map(blocks.map((block, index) => [block.id, index])) };
}

/** The queue as the Mac holds it, with this device's messages on their way into it after it, until each is there. */
export function queuedWithOutgoing(queued: QueuedMessage[], outgoing: readonly Outgoing<unknown>[]): QueuedMessage[] {
  const waiting = outgoing.filter((message) => message.place === "queue" && !(message.landedAt !== undefined && queuedAs(queued, message)));
  if (!waiting.length) return queued;
  return [...queued, ...waiting.map((message) => ({ id: message.id, text: message.text, attachments: message.attachments, queuedAt: message.at }))];
}

const queuedAs = (queued: QueuedMessage[], message: Outgoing<unknown>) => queued.some((entry) => entry.text === message.text && !message.queuedBefore.includes(entry.id));

/** Whether any message here is still on its way into the queue, while the queue's own controls wait for it. */
export const queueing = (outgoing: readonly Outgoing<unknown>[]) => outgoing.some((message) => message.place === "queue" && message.landedAt === undefined && message.error === undefined);

/** How long a message the Mac took waits for its recorded copy before giving way, as one that went into the queue never shows. */
const SETTLE_MS = 2000;
/** How long a send behind another waits to see that one take hold before planning on what it sees. */
const CATCH_UP_MS = 3000;

type Submitter = { submit(request: SubmitRequest, message: OutgoingMessage): Promise<SubmitPlan["kind"]> };
/** Where a message goes instead of to the conversation's agent, such as to an Orcling it asks by name. */
export type Route = (message: OutgoingMessage) => Promise<void>;

/** Waits for the turn the send before started to show as working: a new run shows first, and still plans as a start. */
function untilCaughtUp(now: () => Omit<SubmitRequest, "now">): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now();
    const check = () => (now().working || Date.now() - started > CATCH_UP_MS ? resolve() : setTimeout(check, 50));
    check();
  });
}

/** What a composer gives the outbox to send with. */
interface OutboxSends<D> {
  key: string;
  submitter: Submitter;
  request: Omit<SubmitRequest, "now">;
  /** The queue as the Mac holds it. */
  queued: readonly QueuedMessage[];
  newId: () => string;
  /** Puts what the composer held back in it, after what is there now, and says why when a send failed. */
  giveBack: (draft: D, failure: string | null) => void;
  /** Where a message goes instead of to the agent, when somewhere else takes it. */
  route?: ((message: OutgoingMessage) => Route | undefined) | undefined;
}

/**
 * Sends the way a chat does. A message shows as sent the moment it is sent, in the conversation or in the queue while a
 * turn runs, and the composer is free again. Sends go out one at a time, each planned on the conversation as it stands
 * once the one before has taken hold, so two quick messages never start two processes. A message that does not go
 * stays where it shows with Retry and Edit; one that could not join the queue goes back to the composer with the reason.
 */
export function useOutbox<D>(outbox: Outbox<D>, { key, submitter, request, queued, newId, giveBack, route }: OutboxSends<D>) {
  // A queued callback can outlive its screen. Only renders of its original scope update its destination.
  const current = { submitter, request, queued, giveBack, route };
  const scope = useRef<{ key: string; chain: Promise<void>; inFlight: number; landed: boolean; current: typeof current } | null>(null);
  if (scope.current?.key !== key) scope.current = { key, chain: Promise.resolve(), inFlight: 0, landed: false, current };
  const delivery = scope.current;
  delivery.current = current;

  const deliver = useCallback(
    async (message: Outgoing<D>, behind: boolean) => {
      if (behind && delivery.landed) await untilCaughtUp(() => delivery.current.request);
      if (!outbox.read(key).some((each) => each.id === message.id)) return;
      // Planned on the conversation as it stands now; what it says and the task it carries are its own.
      const { task: _task, ...now } = delivery.current.request;
      const going: SubmitRequest = { ...now, now: message.now, ...(message.task && { task: message.task }) };
      delivery.landed = false;
      const outgoing = { ...message.message, messageId: message.id };
      try {
        const to = delivery.current.route?.(outgoing);
        const kind = to ? (await to(outgoing), "continue") : await delivery.current.submitter.submit(going, outgoing);
        delivery.landed = true;
        const place = kind === "queue" ? "queue" : "conversation";
        outbox.change(key, message.id, (shown) => ({ ...shown, place, landedAt: Date.now(), ...(place !== shown.place && { queuedBefore: delivery.current.queued.map((entry) => entry.id) }) }));
        setTimeout(() => {
          if (outbox.read(key).find((row) => row.id === message.id)?.landedAt !== undefined) outbox.remove(key, message.id);
        }, SETTLE_MS);
      } catch (error) {
        const failure = error instanceof Error ? error.message : "Message couldn’t send.";
        if (message.place === "conversation") return outbox.change(key, message.id, (shown) => ({ ...shown, error: failure, failedAt: Date.now() }));
        if (!outbox.read(key).some((each) => each.id === message.id)) return;
        delivery.current.giveBack(message.draft, failure);
        outbox.remove(key, message.id);
      }
    },
    [outbox, key, delivery],
  );

  const enqueue = useCallback(
    (message: Outgoing<D>) => {
      const behind = delivery.inFlight > 0;
      delivery.inFlight += 1;
      delivery.chain = delivery.chain
        .then(() => deliver(message, behind))
        .finally(() => {
          delivery.inFlight -= 1;
        });
      return delivery.chain;
    },
    [deliver, delivery],
  );

  /** Shows the message at once and sends it; a send that cannot be planned throws before anything shows. */
  const send = useCallback(
    (sent: SubmitRequest, message: OutgoingMessage, draft: D) => {
      const routed = delivery.current.route?.(message);
      const plan = routed ? null : planSubmit(sent);
      if (plan?.kind === "blocked") throw new Error(plan.reason);
      const queue = plan?.kind === "queue";
      const outgoing: Outgoing<D> = {
        // The id the Mac records it under: a cloud message's own request id or its task's, else a new one.
        id: message.requestId ?? sent.task?.requestId ?? `user-${newId()}`,
        text: messageBody(message.text, message.attachments),
        attachments: message.attachments,
        at: Date.now(),
        place: queue ? "queue" : "conversation",
        queuedBefore: queue ? delivery.current.queued.map((entry) => entry.id) : [],
        now: sent.now,
        message,
        task: sent.task,
        draft,
      };
      outbox.add(key, outgoing);
      void enqueue(outgoing);
    },
    [outbox, key, newId, enqueue, delivery],
  );

  useEffect(
    () =>
      outbox.serve(key, {
        retry(id) {
          outbox.recover(key, id, (message) => {
            const { error: _error, failedAt: _failedAt, ...again } = message;
            outbox.change(key, id, () => again);
            return enqueue(again);
          });
        },
        edit(id) {
          outbox.recover(key, id, (message) => {
            delivery.current.giveBack(message.draft, null);
            outbox.remove(key, id);
          });
        },
      }),
    [outbox, key, enqueue, delivery],
  );

  return { send };
}
