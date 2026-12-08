import { DEFAULT_CLAUDE_ACCOUNT, harnessCatalog, type AllowanceWindow, type ClaudeAccounts, type HarnessAvailability, type HarnessId, type ProviderUsage } from "@openorc/protocol";
import { useRpc, useRpcs } from "./client";

/** `tint`: the color of a Claude account's mark, which tells two accounts apart; the agent's own when unset. */
export type UsageAccount = { provider: HarnessId; claudeAccountId?: string; fxModel?: string; name: string; tint?: string | undefined };
export type UsageAccountReport = UsageAccount & {
  id: string;
  plan: string | null;
  windows: AllowanceWindow[];
  credits: ProviderUsage["credits"];
  context: string;
  status: ProviderUsage["status"] | "loading";
};
export const USAGE_MAX_AGE_MS = 60_000;
const quotaProviders = new Set<HarnessId>(["codex", "claude", "antigravity", "fx"]);

export function usageAccountId(account: UsageAccount): string {
  if (account.provider === "fx" && account.fxModel) return `fx:${account.fxModel.split("/")[0]}`;
  return account.provider === "claude" ? `claude:${account.claudeAccountId ?? DEFAULT_CLAUDE_ACCOUNT}` : account.provider;
}

export function usageParams(account: Pick<UsageAccount, "provider" | "claudeAccountId" | "fxModel">) {
  return {
    provider: account.provider,
    ...(account.provider === "claude" ? { claudeAccountId: account.claudeAccountId ?? DEFAULT_CLAUDE_ACCOUNT } : {}),
    ...(account.provider === "fx" && account.fxModel ? { fxModel: account.fxModel } : {}),
    maxAgeMs: USAGE_MAX_AGE_MS,
  };
}

/** The accounts the usage table lists. Each row's logo says its agent, so several Claude accounts go by their own names. */
function listedAccounts(installed: HarnessAvailability[], claude: ClaudeAccounts | undefined): UsageAccount[] {
  const enabled = claude?.accounts.filter((account) => account.enabled) ?? [];
  return installed.flatMap<UsageAccount>(({ id, state }) => {
    if (state === "not_found" || !quotaProviders.has(id)) return [];
    if (id !== "claude") return [{ provider: id, name: harnessCatalog[id].name }];
    return enabled.map((account) => ({ provider: id, claudeAccountId: account.id, name: enabled.length > 1 ? account.name : "Claude", tint: account.color }));
  });
}

/**
 * Every account's usage. Independent queries let cached and fast accounts appear while another CLI is still answering.
 * `current` is the account a conversation is on, which leads the list and shows before the rest are found; null where
 * no account is the one in use. `kept` holds the answers longer than a read is otherwise kept, for a screen that
 * shows its last ones the moment it opens again.
 */
export function useUsageAccounts(current: UsageAccount | null, kept: { gcTime?: number } = {}) {
  const options = { ...kept, staleTime: USAGE_MAX_AGE_MS };
  const availability = useRpc("agents.availability", {}, options);
  const hasClaude = availability.data?.some(({ id, state }) => id === "claude" && state !== "not_found") ?? current?.provider === "claude";
  const claude = useRpc("claude.accounts.list", {}, { ...options, enabled: hasClaude });
  const accounts = listedAccounts(availability.data ?? [], claude.data).map((account) => (account.provider === "fx" && current?.provider === "fx" ? current : account));
  if (current) {
    const discovering = !availability.data || (current.provider === "claude" && hasClaude && !claude.data);
    if (discovering && quotaProviders.has(current.provider) && !accounts.some((account) => usageAccountId(account) === usageAccountId(current))) accounts.unshift(current);
    accounts.sort((a, b) => Number(usageAccountId(b) === usageAccountId(current)) - Number(usageAccountId(a) === usageAccountId(current)));
  }
  const reports = useRpcs("providers.usage", accounts.map(usageParams), options);
  return {
    accounts: accounts.map((account, index): UsageAccountReport => {
      const report = reports[index]!;
      return {
        ...account,
        id: usageAccountId(account),
        plan: report.data?.plan ?? null,
        windows: report.data?.windows ?? [],
        credits: report.data?.credits ?? [],
        context: report.data?.context ?? "",
        status: usageReadStatus(report),
      };
    }),
    pending: availability.isPending || (hasClaude && claude.isPending),
    failed: availability.isError || (hasClaude && claude.isError),
  };
}

export function usageReadStatus(report: { data: ProviderUsage | undefined; isError: boolean; isFetching: boolean }): UsageAccountReport["status"] {
  if (report.isError || report.data?.status === "error") return report.isFetching ? "loading" : "error";
  return report.data?.status ?? "loading";
}
