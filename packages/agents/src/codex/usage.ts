import { withCodexConnection } from "./connection.js";
import type { StdioJsonRpc } from "../jsonrpc.js";

export interface CodexUsageOptions {
  binary?: string;
  env?: Readonly<NodeJS.ProcessEnv>;
}

export interface CodexAccountReport {
  account: unknown;
  limits: unknown;
}

export type CodexUsageReport = CodexAccountReport | { kind: "limitsOnly"; limits: unknown };
type CodexAccount = { type?: string } | null;

// Account and allowance lookups can both wait on the network. Bound the whole connection.
const ACCOUNT_TIMEOUT_MS = 60_000;
// Leave time to read allowances independently if workspace discovery stalls.
const USAGE_PROFILE_TIMEOUT_MS = 20_000;

function readProfile(rpc: StdioJsonRpc, timeoutMs?: number): Promise<{ account: CodexAccount }> {
  return rpc.request("account/read", { refreshToken: false }, timeoutMs);
}

async function accountReport(rpc: StdioJsonRpc, { account }: { account: CodexAccount }): Promise<CodexAccountReport> {
  const limits = account?.type === "chatgpt" ? await rpc.request("account/rateLimits/read") : null;
  return { account, limits };
}

async function allowanceReport(rpc: StdioJsonRpc): Promise<CodexUsageReport> {
  const limits = await rpc.request("account/rateLimits/read", { excludeResetCreditDetails: true }).catch((error: unknown) => {
    // Older CLIs may accept only an empty params object.
    if (error instanceof Error && /^rpc error -32602:/.test(error.message)) return rpc.request("account/rateLimits/read");
    throw error;
  });
  return { kind: "limitsOnly", limits };
}

/** Read-only account calls: no thread, inference, or access to credential files. */
export function readCodexUsage(options: CodexUsageOptions & { allowancesOnly?: boolean } = {}): Promise<CodexUsageReport> {
  return withCodexConnection<CodexUsageReport>({ ...options, timeoutMs: ACCOUNT_TIMEOUT_MS }, async (rpc) => {
    if (options.allowancesOnly) {
      const auth = await rpc.request<{ authMethod?: string }>("getAuthStatus", { includeToken: false, refreshToken: false }, 3000).catch(() => null);
      if (auth?.authMethod === "chatgpt") return allowanceReport(rpc);
    }
    const profile = await readProfile(rpc, USAGE_PROFILE_TIMEOUT_MS).catch(() => null);
    if (!profile || (options.allowancesOnly && profile.account?.type === "chatgpt")) return allowanceReport(rpc);
    return accountReport(rpc, profile);
  });
}

export type CodexResetOutcome = "reset" | "alreadyRedeemed" | "nothingToReset" | "noCredit" | "unsupported";

/** Recheck and authorize on the same connection that redeems the reset. */
export function consumeCodexReset(input: { idempotencyKey: string; creditId?: string }, options: CodexUsageOptions, authorize: (report: CodexAccountReport) => void): Promise<CodexResetOutcome> {
  return withCodexConnection({ ...options, timeoutMs: ACCOUNT_TIMEOUT_MS }, async (rpc) => {
    authorize(await accountReport(rpc, await readProfile(rpc)));
    try {
      const result = await rpc.request<{ outcome: string }>("account/rateLimitResetCredit/consume", input, 8000);
      if (["reset", "alreadyRedeemed", "nothingToReset", "noCredit"].includes(result.outcome)) return result.outcome as CodexResetOutcome;
      throw new Error("Unknown reset outcome");
    } catch (error) {
      if (error instanceof Error && /^rpc error -32601:/.test(error.message)) return "unsupported";
      throw error;
    }
  });
}
