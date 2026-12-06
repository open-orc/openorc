import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { QueuedMessage } from "@openorc/protocol";
import { messageBody, planSubmit, type OutgoingMessage, type SubmitPlan, type SubmitRequest } from "./conversation-submit.js";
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
  serve(key: string, actions: OutboxActions): () => void;
  retry(key: string, id: string): void;
  edit(key: string, id: string): void;
}

const NONE: readonly never[] = [];

/**
 * The messages each conversation has on their way, kept apart from any screen, so one sent just before the person
 * moves on still lands, or waits with Retry, when they come back. Keyed by conversation.
 */
export function createOutbox<D>(): Outbox<D> {
  const lists = new Map<string, readonly Outgoing<D>[]>();
  const listeners = new Map<string, Set<() => void>>();
  // Every composer open on the conversation serves it, the newest first, so one closing leaves the others serving.
  const served = new Map<string, OutboxActions[]>();
  const read = (key: string) => lists.get(key) ?? NONE;
  const write = (key: string, next: readonly Outgoing<D>[]) => {
    if (next.length) lists.set(key, next);
    else lists.delete(key);
    listeners.get(key)?.forEach((listener) => listener());
  };
  return {
    read,
    subscribe(key, listener) {
      const group = listeners.get(key) ?? new Set();
      group.add(listener);
      listeners.set(key, group);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(key);
      };
    },
    add: (key, message) => write(key, [...read(key), message]),
    change: (key, id, change) =>
      write(
        key,
        read(key).map((message) => (message.id === id ? change(message) : message)),
      ),
    remove: (key, id) =>
      write(
        key,
        read(key).filter((message) => message.id !== id),
      ),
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
export function useOutgoing<D>(outbox: Outbox<D>, key: string): readonly Outgoing<D>[] {
  const subscribe = useCallback((listener: () => void) => outbox.subscribe(key, listener), [outbox, key]);
  return useSyncExternalStore(subscribe, () => outbox.read(key));
}

/** The conversation as recorded, with this device's messages still on their way after it. A recorded copy wins. */
export function withOutgoing(run: RunTranscript | null, outgoing: readonly Outgoing<unknown>[]): RunTranscript | null {
  const shown = outgoing.filter((message) => message.place === "conversation");
  if (!shown.length) return run;
  const recorded = new Set(run?.blocks.map((block) => block.id));
  const waiting = shown.filter((message) => !recorded.has(message.id));
  if (!waiting.length) return run;
  const base = run ?? emptyRun("pending");
  const blocks: Block[] = [
    ...base.blocks,
    ...waiting.map((message): Block => ({
      id: message.id,
      kind: "message",
      role: "user",
      text: message.text,
      streaming: false,
      at: message.at,
      pending: true,
      ...(message.error !== undefined && { failed: message.error }),
      ...(message.attachments.length && { attachments: message.attachments }),
    })),
  ];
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

function untilCaughtUp(now: () => Omit<SubmitRequest, "now">, before: Omit<SubmitRequest, "now">): Promise<void> {
  const caughtUp = () => now().working || now().activeRun?.id !== before.activeRun?.id;
  return new Promise((resolve) => {
    const started = Date.now();
    const check = () => (caughtUp() || Date.now() - started > CATCH_UP_MS ? resolve() : setTimeout(check, 50));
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
  const latest = useRef({ submitter, request, queued, giveBack, route });
  latest.current = { submitter, request, queued, giveBack, route };
  const chain = useRef<Promise<void>>(Promise.resolve());
  const inFlight = useRef(0);
  const last = useRef<{ request: Omit<SubmitRequest, "now">; landed: boolean } | null>(null);

  const deliver = useCallback(
    async (message: Outgoing<D>, behind: boolean) => {
      if (behind && last.current?.landed) await untilCaughtUp(() => latest.current.request, last.current.request);
      // Planned on the conversation as it stands now; what it says and the task it carries are its own.
      const { task: _task, ...now } = latest.current.request;
      const going: SubmitRequest = { ...now, now: message.now, ...(message.task && { task: message.task }) };
      last.current = { request: going, landed: false };
      const outgoing = { ...message.message, messageId: message.id };
      try {
        const to = latest.current.route?.(outgoing);
        const kind = to ? (await to(outgoing), "continue") : await latest.current.submitter.submit(going, outgoing);
        last.current = { request: going, landed: true };
        const place = kind === "queue" ? "queue" : "conversation";
        outbox.change(key, message.id, (shown) => ({ ...shown, place, landedAt: Date.now(), ...(place !== shown.place && { queuedBefore: latest.current.queued.map((entry) => entry.id) }) }));
        setTimeout(() => outbox.remove(key, message.id), SETTLE_MS);
      } catch (error) {
        const failure = error instanceof Error ? error.message : "Message couldn’t send.";
        if (message.place === "conversation") return outbox.change(key, message.id, (shown) => ({ ...shown, error: failure }));
        outbox.remove(key, message.id);
        latest.current.giveBack(message.draft, failure);
      }
    },
    [outbox, key],
  );

  const enqueue = useCallback(
    (message: Outgoing<D>) => {
      const behind = inFlight.current > 0;
      inFlight.current += 1;
      chain.current = chain.current
        .then(() => deliver(message, behind))
        .finally(() => {
          inFlight.current -= 1;
        });
    },
    [deliver],
  );

  /** Shows the message at once and sends it; a send that cannot be planned throws before anything shows. */
  const send = useCallback(
    (sent: SubmitRequest, message: OutgoingMessage, draft: D) => {
      const routed = latest.current.route?.(message);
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
        queuedBefore: queue ? latest.current.queued.map((entry) => entry.id) : [],
        now: sent.now,
        message,
        task: sent.task,
        draft,
      };
      outbox.add(key, outgoing);
      enqueue(outgoing);
    },
    [outbox, key, newId, enqueue],
  );

  useEffect(
    () =>
      outbox.serve(key, {
        retry(id) {
          const message = outbox.read(key).find((each) => each.id === id);
          if (!message || message.error === undefined) return;
          const { error: _error, ...again } = message;
          outbox.change(key, id, () => again);
          enqueue(again);
        },
        edit(id) {
          const message = outbox.read(key).find((each) => each.id === id);
          if (!message || message.error === undefined) return;
          outbox.remove(key, id);
          latest.current.giveBack(message.draft, null);
        },
      }),
    [outbox, key, enqueue],
  );

  return { send };
}
