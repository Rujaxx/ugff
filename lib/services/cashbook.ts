import { eq, sql } from "drizzle-orm";
import { istParts } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { cashEntries } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import type { OpeningBalanceInput } from "@/lib/validation/cashbook.schema";

type Executor = Db | Tx;

export interface OpeningBalance {
  /** True once opening entries exist; the balance can then never be changed here. */
  set: boolean;
  cashPaise: number;
  bankPaise: number;
  /** YYYY-MM-DD of the opening entries, or null while not set. */
  entryDate: string | null;
}

/** The opening balance as recorded in the cash book. */
export async function getOpeningBalance(db: Executor): Promise<OpeningBalance> {
  const rows = await db
    .select({
      account: cashEntries.account,
      amountPaise: cashEntries.amountPaise,
      entryDate: cashEntries.entryDate,
    })
    .from(cashEntries)
    .where(eq(cashEntries.category, "opening"));
  const total = (account: string) =>
    rows.filter((row) => row.account === account).reduce((sum, row) => sum + row.amountPaise, 0);
  return {
    set: rows.length > 0,
    cashPaise: total("cash"),
    bankPaise: total("bank"),
    entryDate: rows[0]?.entryDate ?? null,
  };
}

/**
 * Record the opening balance: one `opening` "in" entry per account that has money. It can be done
 * once, and only while the cash book is completely empty, so it is always the first entry. The
 * book is locked for the check, so two parallel attempts cannot both succeed.
 */
export async function setOpeningBalance(
  tx: Tx,
  input: OpeningBalanceInput & { actorId: string; now?: Date; ip?: string | null },
): Promise<OpeningBalance> {
  const now = input.now ?? new Date();
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ugff.cashbook'))`);

  const [existing] = await tx.select({ id: cashEntries.id }).from(cashEntries).limit(1);
  if (existing) {
    throw new AppError(
      "wrong_state",
      "The opening balance can only be set once, before any other entry.",
    );
  }

  const p = istParts(now);
  const entryDate = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  const lines = [
    { account: "cash", amountPaise: input.cashPaise },
    { account: "bank", amountPaise: input.bankPaise },
  ].filter((line) => line.amountPaise > 0);

  await tx.insert(cashEntries).values(
    lines.map((line) => ({
      ...line,
      direction: "in",
      category: "opening",
      entryDate,
      narration: "Opening balance",
      createdBy: input.actorId,
    })),
  );
  await audit.log(tx, {
    actorId: input.actorId,
    action: "opening_balance.set",
    entityType: "settings",
    entityId: "opening_balance",
    after: { cashPaise: input.cashPaise, bankPaise: input.bankPaise, entryDate },
    ip: input.ip,
  });
  return { set: true, cashPaise: input.cashPaise, bankPaise: input.bankPaise, entryDate };
}
