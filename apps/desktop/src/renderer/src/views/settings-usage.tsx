import { harnessCatalog, type ProviderUsage, type ResetInventory } from "@openorc/protocol";
import { formatUsageTime } from "@openorc/client";
import { useEffect, useId, useRef, useState } from "react";
import { HarnessLogo } from "../components/HarnessLogo";
import { ChevronDown, ExternalLink } from "../components/icons";
import { Button, IconButton, TextButton } from "../components/ui";
import { AmountCell, emptyWords, readingOf } from "../components/UsageAmount";
import { usageReadStatus } from "../lib/account-usage-data";
import { useRpc, useRpcs } from "../lib/client";
import { useEnabledHarnesses } from "../lib/enabled-harnesses";
import { usageRows, type UsageRow, type UsageRowAccount, type UsageRowLayout } from "../lib/usage-rows";
import { ResetControls } from "./settings-resets";

/** The page has the width for three amounts to a row, and lists every limit and balance an account reports. */
const LAYOUT: UsageRowLayout = { cells: 3, every: true };
const AMOUNTS = [0, 1, 2] as const;

/** The login Claude Code itself holds, listed until the accounts are read. */
const CLI_LOGIN = { id: "claude-cli", name: "Existing CLI login", enabled: true, color: undefined };

/** An account to read: an agent's own, or one of Claude's. */
type Listed = { provider: ProviderUsage["provider"]; claudeAccountId?: string; name: string; tint?: string | undefined };

/** One account the page lists, with its report as last read. */
type LimitAccount = UsageRowAccount & {
  name: string;
  /** The color of a Claude account's mark, where it has one. */
  tint: string | undefined;
  report: ProviderUsage | undefined;
  /** The last read failed: amounts still shown are from the read before it. */
  failed: boolean;
  fetching: boolean;
  refresh: () => void;
};

type QuietAccount = Pick<Listed, "provider" | "name" | "tint"> & { id: string; url: string; refresh?: () => void };
type OpenUsage = (url: string, refresh?: () => void) => void;

/** Every account of the enabled agents, Claude's in Claude's place, then the API key memory uses. */
function useLimitAccounts(active: boolean) {
  const enabled = useEnabledHarnesses();
  const claude = useRpc("claude.accounts.list", {}, { enabled: active && enabled.includes("claude") });
  const memory = useRpc("memory.settings.get", {});
  const quiet: QuietAccount[] = enabled.filter((id) => !harnessCatalog[id].reportsLimits).map((id) => ({ id, provider: id, name: harnessCatalog[id].name, url: harnessCatalog[id].accountUsageUrl }));
  const listed = enabled
    .filter((id) => harnessCatalog[id].reportsLimits)
    .flatMap<Listed>((id) =>
      id === "claude"
        ? (claude.data?.accounts ?? [CLI_LOGIN])
            .filter((account) => account.enabled)
            .map((account) => ({ provider: id, claudeAccountId: account.id, name: `Claude · ${account.name}`, tint: account.color }))
        : [{ provider: id, name: harnessCatalog[id].name }],
    );
  if (memory.data?.hasApiKey || memory.data?.provider === "apikey") listed.push({ provider: "anthropic-api", name: "Anthropic API" });
  const reads = useRpcs(
    "providers.usage",
    listed.map(({ provider, claudeAccountId }) => ({ provider, ...(claudeAccountId ? { claudeAccountId } : {}) })),
    { enabled: active, staleTime: 60_000 },
  );
  const accounts = listed.map((account, index): LimitAccount => {
    const read = reads[index]!;
    return {
      provider: account.provider,
      name: account.name,
      tint: account.tint,
      id: account.claudeAccountId ? `claude:${account.claudeAccountId}` : account.provider,
      plan: read.data?.plan ?? null,
      windows: read.data?.windows ?? [],
      credits: read.data?.credits ?? [],
      context: read.data?.context ?? "",
      status: usageReadStatus(read),
      report: read.data,
      failed: read.isError || read.data?.status === "error",
      fetching: read.isFetching,
      refresh: () => void read.refetch(),
    };
  });
  return { accounts, quiet, memory };
}

/** An account that answered with nothing to show or act on: it is named in one line under the table instead of taking a row. */
const silent = (account: LimitAccount) =>
  (account.status === "available" || account.status === "unavailable") && !account.windows.length && !account.credits.length && !account.report?.resets && !account.report?.message;

/**
 * Every account's limits in one table, the model chip's table at the page's width: accounts with amounts first, those
 * that could not be read after them, and the agents that report no limits in one line under it. A row opens on the
 * report's details and the account's own actions.
 */
export function ProviderUsageOverview({ active }: { active: boolean }) {
  const { accounts, quiet: catalogLinks, memory } = useLimitAccounts(active);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  // Back from the provider's own page, the account opened there is read once more.
  const returning = useRef<(() => void) | null>(null);
  useEffect(() => {
    const onFocus = () => {
      returning.current?.();
      returning.current = null;
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const openUsage: OpenUsage = (url, refresh) => {
    returning.current = refresh ?? null;
    window.openorc.openExternal(url);
  };
  const rows = usageRows(accounts, LAYOUT);
  const rowsOf = (account: LimitAccount) => rows.filter((row) => row.account === account);
  const rank = (account: LimitAccount) => (account.status === "loading" || rowsOf(account).some((row) => row.cells.length > 0) ? 0 : 1);
  const listed = accounts.filter((account) => !silent(account)).sort((a, b) => rank(a) - rank(b));
  const quiet: QuietAccount[] = [
    ...catalogLinks,
    ...accounts.filter(silent).map(({ id, name, provider, tint, report, refresh }) => ({ id, name, provider, tint, url: report?.accountUrl ?? "", refresh })),
  ];
  return (
    <div className="usage-overview">
      {listed.length > 0 && (
        <table className="limits-table">
          <colgroup>
            <col />
            <col className="limits-amount" />
            <col className="limits-amount" />
            <col className="limits-amount" />
            <col className="limits-end" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Account</th>
              {rows.some((row) => row.headed) ? (
                <>
                  <th scope="col">5 hours</th>
                  <th scope="col">Week</th>
                  <td colSpan={2} />
                </>
              ) : (
                <td colSpan={4} />
              )}
            </tr>
          </thead>
          {listed.map((account) => (
            <AccountRows key={account.id} account={account} rows={rowsOf(account)} now={now} onOpenUsage={openUsage} />
          ))}
        </table>
      )}
      {quiet.length > 0 && <QuietAccounts accounts={quiet} onOpenUsage={openUsage} />}
      {memory.isError && (
        <p className="text-bad mt-3" role="alert">
          Could not check configured API usage.{" "}
          <Button size="sm" onClick={() => void memory.refetch()}>
            Try again
          </Button>
        </p>
      )}
      <p className="usage-footnote">Each limit belongs to its provider account and may include activity outside OpenOrc. Reset times use your device’s timezone.</p>
    </div>
  );
}

/**
 * One account's rows: its amounts, or its state where it has none, then the details its first row opens. The details
 * stay mounted while closed, so a reset attempt's outcome survives.
 */
function AccountRows({ account, rows, now, onOpenUsage }: { account: LimitAccount; rows: UsageRow<LimitAccount>[]; now: number; onOpenUsage: OpenUsage }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const { report } = account;
  const reading = readingOf(account.status, false);
  return (
    <tbody aria-busy={account.fetching}>
      {rows.map((row, index) => (
        <tr key={row.key} data-more={row.more || undefined} data-usage-provider={index === 0 ? account.provider : undefined} tabIndex={index === 0 ? -1 : undefined}>
          <th scope="row">{row.more ? null : <AccountIdentity account={account} pool={row.pool} first={index === 0} retained={row.cells.length > 0} />}</th>
          {row.cells.length > 0 ? (
            AMOUNTS.map((at) => <AmountCell key={at} amount={row.cells[at]} now={now} reading={reading} roomy />)
          ) : (
            <td className="limits-state" colSpan={AMOUNTS.length}>
              {account.status === "error" ? (
                <span className="limits-failed">
                  <span role="alert">{emptyWords.error}</span>
                  <Button size="sm" onClick={account.refresh}>
                    Try again
                  </Button>
                </span>
              ) : (
                emptyWords[account.status]
              )}
            </td>
          )}
          <td className="limits-end">
            {index === 0 && report && (
              <IconButton size="xs" className="limits-toggle" aria-label={`${account.name} details`} aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)}>
                <ChevronDown size={14} />
              </IconButton>
            )}
          </td>
        </tr>
      ))}
      {report && (
        <tr className="limits-details-row" hidden={!open}>
          <td id={detailsId} colSpan={AMOUNTS.length + 2}>
            <AccountDetails account={account} report={report} onOpenUsage={onOpenUsage} />
          </td>
        </tr>
      )}
    </tbody>
  );
}

/**
 * Who a row belongs to: the agent's mark, the account's name, and the sign-in it reports with the pool of models the
 * row covers. Amounts `retained` from before a failed read say so here, where the row has no cell free for it; the
 * account's first row also says when a reset waits on the person.
 */
function AccountIdentity({ account, pool, first, retained }: { account: LimitAccount; pool: string; first: boolean; retained: boolean }) {
  const detail = [account.context, pool].filter(Boolean).join(" · ");
  return (
    <span className="limits-identity">
      <HarnessLogo id={account.provider === "anthropic-api" ? "claude" : account.provider} size={18} tint={account.tint} className="shrink-0" />
      <span className="limits-identity-text">
        <span className="limits-name">{account.name}</span>
        {account.failed && retained ? (
          <span className="limits-failed">
            <span role="alert">Couldn’t refresh</span>
            <TextButton tone="muted" onClick={account.refresh}>
              Try again
            </TextButton>
          </span>
        ) : (
          <span className="limits-context" data-tip={detail || undefined}>
            {detail || (account.report ? null : "Checking account…")}
          </span>
        )}
        {first && <ResetNote resets={account.report?.resets} />}
      </span>
    </span>
  );
}

/** A reset that waits on the person stays in sight on the row. */
function ResetNote({ resets }: { resets: ResetInventory | undefined }) {
  if (resets?.pendingAttempt)
    return (
      <span className="limits-reset-note" data-warning>
        A reset attempt is unresolved
      </span>
    );
  if (resets?.redemption !== "available" || !resets.availableCount) return null;
  return (
    <span className="limits-reset-note">
      {resets.availableCount} {resets.availableCount === 1 ? "reset" : "resets"} available
    </span>
  );
}

/** What a row opens on: what the report says about itself, the provider's notes and reset options, and the account's own actions. */
function AccountDetails({ account, report: d, onOpenUsage }: { account: LimitAccount; report: ProviderUsage; onOpenUsage: OpenUsage }) {
  return (
    <div className="limits-details">
      <dl className="limits-facts">
        <div>
          <dt>Source</dt>
          <dd>{d.source}</dd>
        </div>
        <div>
          <dt>Last report</dt>
          <dd>{d.refreshedAt === null ? "Not received" : formatUsageTime(d.refreshedAt)}</dd>
        </div>
        {d.checkedAt !== d.refreshedAt && (
          <div>
            <dt>Checked</dt>
            <dd>{formatUsageTime(d.checkedAt)}</dd>
          </div>
        )}
        {d.localRuns !== null && (
          <div>
            <dt>Local activity</dt>
            <dd>{d.localRuns.toLocaleString()} runs · all time, this device</dd>
          </div>
        )}
      </dl>
      <div className="limits-notes">
        {d.windows.some((w) => w.exhausted) && <p className="text-warn">A reported limit is exhausted. Review the reset information or open your provider account for available options.</p>}
        {d.message && <p>{d.message}</p>}
        {d.credits.map((c, index) => (
          <p key={`${c.label}:${index}`}>{c.label} · separate from subscription limits · reset time unavailable</p>
        ))}
        <ResetControls report={d} stale={account.fetching || account.failed || d.status === "disconnected"} />
        {d.localRuns !== null && <p>Local runs are not billable tokens or subscription usage. Distillation calls are excluded.</p>}
      </div>
      <div className="limits-actions">
        <Button size="sm" disabled={account.fetching} onClick={account.refresh}>
          Refresh
        </Button>
        {d.accountUrl && (
          <Button size="sm" onClick={() => onOpenUsage(d.accountUrl, account.refresh)}>
            Open {d.provider === "anthropic-api" ? "Console" : "usage"}
            <ExternalLink size={12} aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}

/** The agents that report no limits, in one line: each opens its provider's own usage page. */
function QuietAccounts({ accounts, onOpenUsage }: { accounts: QuietAccount[]; onOpenUsage: OpenUsage }) {
  const labelId = useId();
  return (
    <div className="limits-quiet">
      <span id={labelId}>{emptyWords.available}</span>
      <ul aria-labelledby={labelId}>
        {accounts.map((account) => (
          <li key={account.id}>
            <TextButton
              tone="muted"
              className="limits-quiet-account"
              data-usage-provider={account.provider}
              disabled={!account.url}
              aria-label={`Open ${account.name} usage`}
              onClick={() => onOpenUsage(account.url, account.refresh)}
            >
              <HarnessLogo id={account.provider === "anthropic-api" ? "claude" : account.provider} size={14} tint={account.tint} className="shrink-0" />
              {account.name}
              <ExternalLink size={12} aria-hidden="true" />
            </TextButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
