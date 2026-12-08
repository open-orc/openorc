import type { Db } from "@openorc/db";
import type { Run } from "@openorc/protocol";
import { expect, it } from "vitest";
import { createRunsHandlers } from "./runs.js";

it("hands the person's message, and a denial's note, to the thread service to send into the run", async () => {
  const sent: unknown[][] = [];
  const resolved: unknown[][] = [];
  const handlers = createRunsHandlers({
    db: {} as Db,
    dataDir: "/tmp",
    runService: { resolveApproval: (...args: unknown[]) => void resolved.push(args) } as never,
    threadService: { sendToRun: async (...args: unknown[]) => void sent.push(args) } as never,
  });
  await expect(handlers["runs.send"]({ runId: "run-1", text: "Also check the docs.", attachments: ["/tmp/shot.png"], messageId: "m1" })).resolves.toBeNull();
  await handlers["approvals.resolve"]({ runId: "run-1", approvalId: "build", decision: "deny", note: "Build only the pricing page" });
  await handlers["approvals.resolve"]({ runId: "run-1", approvalId: "test", decision: "allow", note: "ignored" });
  expect(resolved.map(([, approvalId, decision]) => [approvalId, decision])).toEqual([
    ["build", "deny"],
    ["test", "allow"],
  ]);
  expect(sent).toEqual([
    ["run-1", "Also check the docs.", ["/tmp/shot.png"], "m1"],
    ["run-1", "Build only the pricing page"],
  ]);
});

it("brings a resolved thread back before the person's next turn starts in it", async () => {
  const order: string[] = [];
  const handlers = createRunsHandlers({
    db: {} as Db,
    dataDir: "/tmp",
    runService: {} as never,
    threadService: {
      reopenForMessage: (threadId: string) => void order.push(`reopen ${threadId}`),
      continueThread: async (threadId: string) => {
        order.push(`continue ${threadId}`);
        return { id: "run-2", threadId } as Run;
      },
    } as never,
  });
  await handlers["runs.start"]({ threadId: "thread-1", agent: "codex", model: undefined, mode: "act", permissionMode: "trusted", prompt: "One more thing" } as never);
  expect(order).toEqual(["reopen thread-1", "continue thread-1"]);
});
