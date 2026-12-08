import { captureLaunchEnvironment } from "@openorc/agents";
import { harnessLoggedIn, type HarnessId } from "@openorc/protocol";
import type { ClaudeAccountChecks } from "./claude-account-checks.js";
import type { ClaudeAccountService } from "./claude-accounts.js";
import type { ProviderInfo } from "./memory.js";
import type { RunService } from "./runs.js";
import type { AppSettingsService } from "./settings.js";
import type { ShellEnvironment } from "./shell-environment.js";

interface Dependencies {
  /** Read when asked: the run service is made after the services that work in the background. */
  runs: () => Pick<RunService, "models" | "agentUpdating">;
  checks: Pick<ClaudeAccountChecks, "info">;
  settings: Pick<AppSettingsService, "enabledHarnesses">;
  environment: Pick<ShellEnvironment, "current">;
  claudeAccounts: Pick<ClaudeAccountService, "environment">;
}

/**
 * How work that runs behind the conversations, such as memory and text generation, reaches the person's agents: the
 * models each offers, which are signed in, and how to launch one. An agent turned off in Settings, or one being
 * updated, is not launched.
 */
export function backgroundProviders({ runs, checks, settings, environment, claudeAccounts }: Dependencies): ProviderInfo {
  return {
    models: (agent, accountId) => runs().models(agent, undefined, undefined, accountId),
    loggedIn: (accountId) =>
      checks
        .info(accountId)
        .then((info) => Object.fromEntries(info.harnesses.map((row) => [row.id, settings.enabledHarnesses().includes(row.id) && harnessLoggedIn(row)])) as Record<HarnessId, boolean>),
    launch: (agent, accountId) => {
      if (!settings.enabledHarnesses().includes(agent)) return null;
      if (runs().agentUpdating(agent)) return null;
      try {
        const snapshot = environment.current();
        return captureLaunchEnvironment(agent, agent === "claude" ? claudeAccounts.environment(snapshot, accountId) : snapshot);
      } catch {
        return null;
      }
    },
  };
}
