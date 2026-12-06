import { runs, tasks, threadQueue, type Db } from "@openorc/db";
import type { Run } from "@openorc/protocol";
import type { Handlers } from "./types.js";

type Delivery = Pick<Handlers, "runs.start" | "runs.send" | "threads.queue">;

/** All three composer RPCs claim the same delivery. Only an acceptance survives the call or a core restart. */
export function withMessageDelivery<T extends Delivery>(db: Db, handlers: T): T & Pick<Handlers, "runs.delivery"> {
  const pending = new Map<string, { text: string; files: string; result: Promise<Run | null> }>();
  function once(scope: string, id: string, text: string, attachments: string[] | undefined, deliver: () => Promise<Run | null>) {
    const key = JSON.stringify([scope, id]);
    const active = pending.get(key);
    const files = JSON.stringify(attachments ?? []);
    const queued = db.stmt("SELECT text, attachments AS files FROM thread_queue WHERE thread_id = ? AND request_key = ?").get(scope, id);
    const original = active ?? queued;
    if (original && (original.text !== text || original.files !== files)) throw new Error("This message request key already identifies different content.");
    if (active) return active.result;
    const receipt = db.stmt("SELECT run_id FROM message_deliveries WHERE scope = ? AND message_id = ?").get(scope, id);
    if (receipt) return Promise.resolve(runs.get(db, String(receipt.run_id)));
    if (queued) return Promise.resolve(runs.listForThread(db, scope).at(-1) ?? null);
    const operation = Promise.resolve()
      .then(deliver)
      .then((run) => {
        if (run) {
          const save = db.stmt("INSERT OR IGNORE INTO message_deliveries(scope, message_id, run_id) VALUES (?, ?, ?)");
          save.run(scope, id, run.id);
          if (run.threadId && run.threadId !== scope) save.run(run.threadId, id, run.id);
        }
        return run;
      })
      .finally(() => pending.delete(key));
    pending.set(key, { text, files, result: operation });
    return operation;
  }

  return {
    ...handlers,
    "runs.delivery": async ({ threadId, taskId, messageId, sender }) => {
      if (sender) throw new Error("The sending account changed.");
      const thread = threadId ?? (taskId && tasks.get(db, taskId)?.executionThreadId) ?? null;
      const task = taskId ? `task:${taskId}` : null;
      for (const scope of [task, thread]) {
        const active = pending.get(JSON.stringify([scope, messageId]));
        if (active) await active.result.catch(() => undefined);
      }
      return Boolean(
        db
          .stmt(
            `
        SELECT 1 FROM message_deliveries WHERE scope IN (?, ?) AND message_id = ?
        UNION ALL SELECT 1 FROM thread_queue WHERE thread_id = ? AND request_key = ?
        UNION ALL SELECT 1 FROM thread_messages WHERE thread_id = ? AND id = ? AND role = 'user'
        UNION ALL SELECT 1 FROM events WHERE run_id IN (SELECT id FROM runs WHERE thread_id = ? OR task_id = ?)
          AND kind = 'message.completed' AND json_extract(payload, '$.role') = 'user' AND json_extract(payload, '$.messageId') = ?
        LIMIT 1`,
          )
          .get(thread, task, messageId, thread, messageId, thread, messageId, thread, taskId ?? null, messageId),
      );
    },
    "runs.start": async (params) => {
      if (params.sender) throw new Error("The sending account changed.");
      const { messageId, threadId, taskId } = params;
      if (!messageId || (!threadId && !taskId)) return handlers["runs.start"](params);
      const scope = threadId ?? tasks.get(db, taskId!)?.executionThreadId ?? `task:${taskId}`;
      const run = await once(scope, messageId, params.prompt, params.attachments, async () => handlers["runs.start"](params));
      if (!run) throw new Error("The message was already accepted into the queue.");
      return run;
    },
    "runs.send": async (params) => {
      if (params.sender) throw new Error("The sending account changed.");
      const run = params.messageId && runs.get(db, params.runId);
      if (!run || !params.messageId) return handlers["runs.send"](params);
      await once(run.threadId ?? `task:${run.taskId}`, params.messageId, params.text, params.attachments, async () => {
        await handlers["runs.send"](params);
        return run;
      });
      return null;
    },
    "threads.queue": async (params) => {
      if (params.sender) throw new Error("The sending account changed.");
      if (!params.requestKey) return handlers["threads.queue"](params);
      await once(params.id, params.requestKey, params.text, params.attachments, async () => {
        await handlers["threads.queue"](params);
        return runs.listForThread(db, params.id).at(-1) ?? null;
      });
      return threadQueue.list(db, params.id);
    },
  };
}
