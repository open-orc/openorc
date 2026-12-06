import { limitModel, percentLeft, sessionWindow, weeklyWindow, windowLabel, type AllowanceWindow, type ProviderCredit, type ProviderUsage } from "@openorc/protocol";
import type { UsageAccountReport } from "./account-usage-data";

/** What one cell of the usage table holds: a limit's share left, or a balance. A caption names a limit its column's head does not. */
export type UsageAmount = { limit: AllowanceWindow; caption?: string } | { credit: ProviderCredit };

/** What a table's rows take from an account's report. */
export type UsageRowAccount = Pick<UsageAccountReport, "id" | "plan" | "windows" | "credits" | "context" | "status"> & { provider: ProviderUsage["provider"] };

/**
 * How a table sets amounts out: so many to a row, and whether it lists every limit and balance an account reports or
 * its 5-hour and weekly limits alone.
 */
export interface UsageRowLayout {
  cells: number;
  every: boolean;
}

/**
 * One row of the usage table: an account, or one pool of its models, with the amounts of its cells. A null cell is a
 * limit the account does not report, and a row with no cells has only its account's state to say. A row that continues
 * the one above it (`more`) holds the amounts that did not fit there.
 */
export interface UsageRow<A extends UsageRowAccount = UsageAccountReport> {
  account: A;
  key: string;
  detail: string;
  /** The pool of models the row's limits cover, where the account reports several. */
  pool: string;
  cells: (UsageAmount | null)[];
  /** Its first two cells are the 5-hour and weekly limits, which the table's heads name. */
  headed: boolean;
  more: boolean;
}

/** A sign-in that is gone or could not be read has no connection to name. */
const unread = (account: UsageRowAccount) => account.status === "disconnected" || account.status === "error";

/** A limit's name under its amount: a week for one model alone goes by the model, as in "Opus week". */
function limitCaption(limit: AllowanceWindow, account: UsageRowAccount): string {
  const model = limitModel(limit);
  return model ? `${model} week` : windowLabel(limit.label, account.provider, account.plan);
}

/**
 * The amounts one pool of an account's models holds, in order, and whether its first two are the 5-hour and weekly
 * limits. Budgets, limits for single models and balances are neither: they follow, each under its own name, the
 * balances with the account's first pool. fx includes named limits with an unknown share. For other accounts the page
 * includes only named limits with a reported share.
 */
function poolAmounts(account: UsageRowAccount, windows: AllowanceWindow[], first: boolean, every: boolean): { amounts: (UsageAmount | null)[]; headed: boolean } {
  const fx = account.provider === "fx";
  const session = sessionWindow(windows);
  const week = weeklyWindow(windows);
  const headed = Boolean(session || week) || (!fx && windows.length > 0);
  const limits = headed ? [session && { limit: session }, week && { limit: week }] : [];
  if (!fx && !every) return { amounts: limits, headed };
  const named = windows.filter((window) => window !== session && window !== week && (fx || percentLeft(window) !== null)).map((limit) => ({ limit, caption: limitCaption(limit, account) }));
  const balances = first ? account.credits.map((credit) => ({ credit })) : [];
  return { amounts: [...limits, ...named, ...balances], headed };
}

/**
 * Every account as rows of one table. Separate model pools get their own row, so one pool never stands in for the
 * others, and amounts past a row's cells carry on in the rows under it. The model chip's table holds two amounts to a
 * row; Settings sets its own `layout`.
 */
export function usageRows<A extends UsageRowAccount>(accounts: A[], layout: UsageRowLayout = { cells: 2, every: false }): UsageRow<A>[] {
  return accounts.flatMap((account) => {
    const pools = new Map<string, AllowanceWindow[]>();
    for (const window of account.windows) pools.set(window.group ?? "", [...(pools.get(window.group ?? "") ?? []), window]);
    if (!pools.size) pools.set("", []);
    const connection = account.provider === "fx" && !unread(account) ? account.context : null;
    return [...pools].flatMap(([pool, windows], index) => {
      const { amounts, headed } = poolAmounts(account, windows, index === 0, layout.every);
      const detail = [connection, account.plan, pool].filter(Boolean).join(" · ");
      const rows: UsageRow<A>[] = [{ account, key: JSON.stringify([account.id, pool]), detail, pool, cells: amounts.slice(0, layout.cells), headed, more: false }];
      for (let at = layout.cells; at < amounts.length; at += layout.cells)
        rows.push({ account, key: JSON.stringify([account.id, pool, at]), detail: "", pool, cells: amounts.slice(at, at + layout.cells), headed: false, more: true });
      return rows;
    });
  });
}
