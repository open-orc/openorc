import type { Db } from "@openorc/db";
import type { McpHost } from "@openorc/mcp";
import type { ComputerService } from "../computer/service.js";
import type { RunService } from "../services/runs.js";
import type { RunContext } from "./context.js";
import { conversationSurface } from "./surface.js";

type Dependencies = {
  db: Db;
  runService: Pick<RunService, "isBusy" | "authorizeAppAction">;
  computer: Pick<ComputerService, "supported" | "run">;
  assertRunAvailable: RunContext["assertRunAvailable"];
};

/**
 * Looking is always allowed. Acting in the computer's apps is free in every mode but Plan, which only looks. A command
 * ends at its next step once its turn is stopped. A core with no desktop to operate gives agents no computer tool.
 */
export function createComputerHost({ db, runService, computer, assertRunAvailable }: Dependencies): Pick<McpHost, "computer"> {
  if (!computer.supported) return {};
  return {
    computer: async (runId, command, cancelled) => {
      assertRunAvailable(runId);
      const surface = conversationSurface(db, runService, runId, "Computer");
      if (command.action === "do") {
        await runService.authorizeAppAction(runId, "computer_input", { toolName: "computer do", reason: "Operate the apps on this computer.", input: command });
      }
      // A stop reaches here two ways: the agent withdraws its call, or its turn ends while the call still runs.
      return computer.run(surface, command, () => cancelled.aborted || !runService.isBusy(runId));
    },
  };
}
