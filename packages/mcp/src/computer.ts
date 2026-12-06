import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ComputerCommand, ComputerStep, type ComputerResult } from "@openorc/protocol";
import { z } from "zod";

/**
 * One flat shape for every action, because agents read a tool's inputs as a single list of fields. The strict
 * per-action shape is checked when the call arrives.
 */
const inputSchema = z
  .object({
    action: z.enum(["apps", "look", "do", "screenshot"]),
    app: z.string().optional().describe("The app's name, as apps lists it."),
    window: z.string().optional().describe("A window id from apps, when the app has several. On do, app and window name the window to report on when no step says which."),
    find: z.string().optional().describe("look: only controls whose name, value or description holds this text."),
    under: z.string().optional().describe("look: only what sits inside this ref."),
    menu: z.boolean().optional().describe("look: the app's menubar. Omit window. If using under, give a ref from this menubar."),
    all: z.boolean().optional().describe("look: include plain text and labels in a read. Searches already include matching text and labels."),
    steps: z
      .array(ComputerStep)
      .optional()
      .describe(
        'do: what to do, in order. Each is {step, ...}: click {ref, count?, button?}, type {ref, text} inserts at the caret, set {ref, value} replaces the value, select {ref, value}, check {ref, on}, expand {ref, open}, scroll {ref, direction, amount?}, press {keys, app?} such as "cmd+s" or "return", menu {app, path} such as ["File", "Save…"], open {app, args?, front?} where front brings the app forward, close {app}, wait {text, app?, timeout?}, drag {from, to}, point {x, y, count?, button?} in screen coordinates.',
      ),
    expect: z.string().optional().describe("do: text that should be on screen once the steps worked. The result says whether it was seen."),
  })
  .strict();

/** What is wrong with a call, as a line the agent can act on. */
function invalid(error: z.ZodError): string {
  const problems = error.issues.map((issue) => `${issue.path.length ? `${issue.path.join(".")}: ` : ""}${issue.message}`);
  return `That computer call is not valid. ${problems.join("; ")}.`;
}

/** `cancelled` aborts when the agent withdraws the call, as it does when its turn is stopped. */
export function registerComputerTool(mcp: McpServer, execute: (command: ComputerCommand, cancelled: AbortSignal) => Promise<ComputerResult>): void {
  mcp.registerTool(
    "computer",
    {
      description:
        "See and operate the apps on this computer through their own controls. apps lists open apps and windows. look needs app and returns its window's controls as lines with refs such as c12. do runs steps in order, stops at the first failure, and returns each step's outcome and what changed on screen. screenshot returns a picture of an app's window, or of the screen without app. Steps work in the background where the app allows it. Plan mode can look but not do.",
      inputSchema,
    },
    async (input, { signal }) => {
      const command = ComputerCommand.safeParse(input);
      if (!command.success) return { content: [{ type: "text" as const, text: invalid(command.error) }], isError: true };
      const { screenshot, text, isError } = await execute(command.data, signal);
      return { content: [{ type: "text" as const, text }, ...(screenshot ? [{ type: "image" as const, ...screenshot }] : [])], isError };
    },
  );
}
