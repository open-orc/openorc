import { randomUUID } from "node:crypto";
import { ClaudeAccount, DEFAULT_CLAUDE_ACCOUNT } from "@openorc/protocol";
import { z } from "zod";
import type { Db } from "./database.js";
import { settings } from "./memories.js";

const columns = "id, name, kind, enabled, created_at AS createdAt, color";
const row = ClaudeAccount.extend({
  enabled: z.union([z.literal(0), z.literal(1)]).transform(Boolean),
  // A row with no color has none to give, so the account reads as wearing Claude's own.
  color: ClaudeAccount.shape.color.nullable().transform((color) => color ?? undefined),
});
const defaultKey = "claude.defaultAccountId";

export const claudeAccounts = {
  list(db: Db): ClaudeAccount[] {
    return z.array(row).parse(db.stmt(`SELECT ${columns} FROM claude_accounts WHERE removed_at IS NULL ORDER BY created_at, id`).all());
  },
  get(db: Db, id: string): ClaudeAccount {
    const value = db.stmt(`SELECT ${columns} FROM claude_accounts WHERE id = ? AND removed_at IS NULL`).get(id);
    if (!value) throw new Error("This Claude account is no longer available. Choose an account in Settings → Connections.");
    return row.parse(value);
  },
  defaultId(db: Db): string {
    return settings.get(db, defaultKey) ?? DEFAULT_CLAUDE_ACCOUNT;
  },
  add(db: Db, name: string): ClaudeAccount {
    const account = ClaudeAccount.parse({ id: randomUUID(), name, kind: "managed", enabled: true, createdAt: Date.now() });
    db.stmt("INSERT INTO claude_accounts (id, name, kind, enabled, created_at) VALUES (?, ?, ?, 1, ?)").run(account.id, account.name, account.kind, account.createdAt);
    return account;
  },
  /** The account with this id, made when missing or removed, else renamed; enabled either way. How the cloud brain takes the Mac's accounts. */
  put(db: Db, input: { id: string; name: string }): ClaudeAccount {
    const name = ClaudeAccount.shape.name.parse(input.name);
    db.stmt("INSERT INTO claude_accounts (id, name, kind, enabled, created_at) VALUES (?, ?, 'managed', 1, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, enabled = 1, removed_at = NULL").run(
      input.id,
      name,
      Date.now(),
    );
    return claudeAccounts.get(db, input.id);
  },
  /** `color`: null takes the account's color away, so it wears Claude's own. */
  update(db: Db, input: { id: string; name?: string; enabled?: boolean; makeDefault?: true; color?: string | null }): ClaudeAccount {
    return db.transaction(() => {
      const account = ClaudeAccount.parse({
        ...claudeAccounts.get(db, input.id),
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        ...(input.color === undefined ? {} : { color: input.color ?? undefined }),
      });
      if (!account.enabled && (input.makeDefault || claudeAccounts.defaultId(db) === account.id)) throw new Error("Choose another default account before disabling this one.");
      db.stmt("UPDATE claude_accounts SET name = ?, enabled = ?, color = ? WHERE id = ?").run(account.name, Number(account.enabled), account.color ?? null, account.id);
      if (input.makeDefault) settings.set(db, defaultKey, account.id);
      return account;
    });
  },
  /**
   * Takes an added account out of every list and lookup; its runs still name it, as history. What pointed at it goes on
   * with another account: the app's default and the Orclings, with their conversations, with `to.app`, and each project's
   * other threads and its schedules with `to.project`, asked once this account is gone. With `keepConversations`, its
   * Orclings and conversations stay on it, where they can no longer continue, since a moved one hands its history over.
   */
  remove(db: Db, id: string, to: { app: string; project: (projectId: string) => string; keepConversations: boolean }): void {
    db.transaction(() => {
      if (claudeAccounts.get(db, id).kind === "cli") throw new Error("The existing CLI login can't be removed.");
      db.stmt("UPDATE claude_accounts SET removed_at = ? WHERE id = ?").run(Date.now(), id);
      claudeAccounts.get(db, to.app);
      if (claudeAccounts.defaultId(db) === id) settings.set(db, defaultKey, to.app);
      db.stmt("UPDATE orchestration_team_members SET claude_account_id = ? WHERE claude_account_id = ?").run(to.app, id);
      if (!to.keepConversations) {
        db.stmt("UPDATE orclings SET claude_account_id = ? WHERE claude_account_id = ?").run(to.app, id);
        db.stmt(
          "UPDATE threads SET claude_account_id = COALESCE((SELECT o.claude_account_id FROM orclings o WHERE o.id = threads.orcling_id), ?) WHERE claude_account_id = ? AND orcling_id IS NOT NULL",
        ).run(to.app, id);
      }
      const moving = to.keepConversations
        ? "SELECT project_id FROM schedules WHERE claude_account_id = ?1"
        : "SELECT project_id FROM threads WHERE claude_account_id = ?1 UNION SELECT project_id FROM schedules WHERE claude_account_id = ?1";
      for (const { project_id: projectId } of db.stmt(moving).all(id) as { project_id: string }[]) {
        const account = to.project(projectId);
        if (!to.keepConversations) db.stmt("UPDATE threads SET claude_account_id = ? WHERE claude_account_id = ? AND project_id = ?").run(account, id, projectId);
        db.stmt("UPDATE schedules SET claude_account_id = ? WHERE claude_account_id = ? AND project_id = ?").run(account, id, projectId);
      }
      // What was kept under its name, as its last checks and model lists.
      db.stmt("DELETE FROM settings WHERE substr(key, -length(?) - 1) = ':' || ?").run(id, id);
    });
  },
};
