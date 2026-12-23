import { titleFromPrompt, type ThreadSummary } from "@openorc/protocol";
import type { Logger } from "../transport.js";
import type { ThreadTitler } from "./thread-inputs.js";

/** A proposal, applied only if the stored title still matches after the model answers. */
export async function nameThread(
  thread: Pick<ThreadSummary, "id" | "title" | "agent" | "claudeAccountId">,
  prompt: string,
  titler: ThreadTitler,
  log: Pick<Logger, "warn">,
  reply: string | null = null,
): Promise<{ title: string; expectedTitle: string } | null> {
  if (!prompt || thread.title !== titleFromPrompt(prompt)) return null;
  try {
    const title = await titler({ request: prompt, reply }, thread.agent, thread.claudeAccountId ?? "claude-cli");
    return title?.trim() ? { title, expectedTitle: thread.title } : null;
  } catch (error) {
    log.warn(`could not name thread ${thread.id}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
