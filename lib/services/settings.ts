import { inArray, sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { expenses, settings } from "@/lib/db/schema";
import { brand } from "@/lib/brand";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import type { SettingsPatch } from "@/lib/validation/settings.schema";

type Executor = Db | Tx;

/** Everything the Chairman can set. Money is paise; null means "not set" / "no limit". */
export interface Settings {
  groupName: string;
  /** The last day of the month on which a payment is still on time. */
  dueDay: number;
  defaultContributionPaise: number | null;
  expenseCategories: string[];
  membersCanSubmitExpenses: boolean;
  loanMaxAmountPaise: number | null;
  loanMaxInstallments: number | null;
  /** Evaluated when a payment is recorded; changing it never touches earlier payments. */
  requireMemberConfirmation: boolean;
}

/** API name -> key in the `settings` table. */
const KEYS: Record<keyof Settings, string> = {
  groupName: "group_name",
  dueDay: "due_day",
  defaultContributionPaise: "default_contribution_paise",
  expenseCategories: "expense_categories",
  membersCanSubmitExpenses: "members_can_submit_expenses",
  loanMaxAmountPaise: "loan_max_amount_paise",
  loanMaxInstallments: "loan_max_installments",
  requireMemberConfirmation: "require_member_confirmation",
};

export const SETTING_DEFAULTS: Settings = {
  groupName: brand.name,
  dueDay: 5,
  defaultContributionPaise: null,
  expenseCategories: ["Meeting", "Administration", "Charity", "Other"],
  membersCanSubmitExpenses: false,
  loanMaxAmountPaise: null,
  loanMaxInstallments: null,
  requireMemberConfirmation: true,
};

const NAMES = Object.keys(KEYS) as (keyof Settings)[];

/** The stored settings with the defaults filled in for anything never set. */
export async function getSettings(db: Executor): Promise<Settings> {
  const rows = await db.select({ key: settings.key, value: settings.value }).from(settings);
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const result: Record<string, unknown> = {};
  for (const name of NAMES) {
    const key = KEYS[name];
    result[name] = stored.has(key) ? stored.get(key) : SETTING_DEFAULTS[name];
  }
  return result as unknown as Settings;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Change some settings. Only values that really change are written, and each one is audited with
 * its previous value. A category that an expense already uses cannot be removed or renamed.
 * Updates are serialised with an advisory lock, so two Owners editing at once cannot interleave.
 */
export async function updateSettings(
  tx: Tx,
  input: { actorId: string; changes: SettingsPatch; now?: Date; ip?: string | null },
): Promise<{ settings: Settings; changed: (keyof Settings)[] }> {
  const now = input.now ?? new Date();
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ugff.settings'))`);

  const before = await getSettings(tx);
  const changed = NAMES.filter(
    (name) => name in input.changes && !same(input.changes[name], before[name]),
  );

  if (changed.includes("expenseCategories")) {
    const next = new Set(input.changes.expenseCategories);
    const removed = before.expenseCategories.filter((name) => !next.has(name));
    if (removed.length > 0) {
      const used = await tx
        .selectDistinct({ category: expenses.category })
        .from(expenses)
        .where(inArray(expenses.category, removed));
      if (used.length > 0) {
        throw new AppError(
          "wrong_state",
          `The category "${used[0].category}" is used by an expense, so it cannot be removed or renamed.`,
          { field: "expenseCategories" },
        );
      }
    }
  }

  for (const name of changed) {
    const value = input.changes[name] as unknown;
    // A JavaScript null would become SQL NULL; the column holds JSON, so store JSON null.
    const stored = value === null ? sql`${"null"}::jsonb` : value;
    await tx
      .insert(settings)
      .values({ key: KEYS[name], value: stored, updatedBy: input.actorId, updatedAt: now })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: stored, updatedBy: input.actorId, updatedAt: now },
      });
    await audit.log(tx, {
      actorId: input.actorId,
      action: "settings.update",
      entityType: "settings",
      entityId: KEYS[name],
      before: { value: before[name] },
      after: { value },
      ip: input.ip,
    });
  }

  return { settings: { ...before, ...pick(input.changes, changed) }, changed };
}

function pick(changes: SettingsPatch, names: (keyof Settings)[]): Partial<Settings> {
  return Object.fromEntries(names.map((name) => [name, changes[name]])) as Partial<Settings>;
}
