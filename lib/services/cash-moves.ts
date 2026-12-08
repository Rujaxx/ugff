import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Role } from "@/lib/auth/roles";
import type { Tx } from "@/lib/db/client";
import { cashEntries } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { lockFund, type Account } from "@/lib/services/cashbook";
import { istDate } from "@/lib/services/dues";
import { postCash } from "@/lib/services/posted-money";
import type { IncomeInput, TransferInput } from "@/lib/validation/cashbook.schema";
import type { AdjustmentInput } from "@/lib/validation/closing.schema";

interface Who {
  id: string;
  role: Role;
}

const KIND_LABEL = { interest: "Interest", donation: "Donation", other: "Other" } as const;

function requireStaff(actor: Who): void {
  if (actor.role === "member") {
    throw new AppError("forbidden", "Only the Chairman, Vice Chairman or Cashier can do this.");
  }
}

/** A date from the form: today when left out, never in the future (IST). */
function entryDateFor(date: string | undefined, now: Date): string {
  const today = istDate(now);
  if (!date) return today;
  if (date > today) {
    throw new AppError("invalid_input", "The date cannot be in the future.", { field: "date" });
  }
  return date;
}

/** What one account holds right now: every `in` minus every `out`. */
export async function accountBalance(tx: Tx, account: Account): Promise<number> {
  const result = await tx.execute(
    sql`select coalesce(sum(case direction when 'in' then amount_paise else -amount_paise end), 0)
        as balance from cash_entries where account = ${account}`,
  );
  return Number((result.rows[0] as { balance: unknown }).balance ?? 0);
}

/** Money in that is not a contribution or a repayment: interest, a donation or something else. */
export async function recordIncome(
  tx: Tx,
  input: { actor: Who; data: IncomeInput; now?: Date; ip?: string | null },
): Promise<{ id: string }> {
  const { actor, data } = input;
  requireStaff(actor);
  const now = input.now ?? new Date();
  const entryDate = entryDateFor(data.date, now);
  const narration = `${KIND_LABEL[data.kind]}: ${data.source}`;
  const id = await postCash(tx, {
    account: data.account,
    direction: "in",
    amountPaise: data.amountPaise,
    category: "income",
    entryDate,
    narration,
    createdBy: actor.id,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "cashbook.income",
    entityType: "cash_entries",
    entityId: id,
    after: {
      kind: data.kind,
      source: data.source,
      account: data.account,
      amountPaise: data.amountPaise,
      entryDate,
    },
    ip: input.ip,
  });
  return { id };
}

/**
 * Move money between cash and bank as two linked entries sharing one source id: an `out` from the
 * source account and an `in` to the other. The fund total does not change. The source account's
 * own balance must cover it, checked under the fund lock.
 */
export async function recordTransfer(
  tx: Tx,
  input: { actor: Who; data: TransferInput; now?: Date; ip?: string | null },
): Promise<{ transferId: string; outId: string; inId: string }> {
  const { actor, data } = input;
  requireStaff(actor);
  const now = input.now ?? new Date();
  const entryDate = entryDateFor(data.date, now);
  await lockFund(tx);
  if ((await accountBalance(tx, data.from)) < data.amountPaise) {
    throw new AppError("insufficient_funds", `There is not enough in ${data.from} for this.`, {
      field: "amountPaise",
    });
  }
  const transferId = randomUUID();
  const base = {
    amountPaise: data.amountPaise,
    category: "transfer",
    sourceType: "transfer",
    sourceId: transferId,
    entryDate,
    createdBy: actor.id,
  };
  const outId = await postCash(tx, {
    ...base,
    account: data.from,
    direction: "out",
    narration: `Moved from ${data.from} to ${data.to}`,
  });
  const inId = await postCash(tx, {
    ...base,
    account: data.to,
    direction: "in",
    narration: `Moved from ${data.from} to ${data.to}`,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "cashbook.transfer",
    entityType: "transfers",
    entityId: transferId,
    after: { from: data.from, to: data.to, amountPaise: data.amountPaise, entryDate, outId, inId },
    ip: input.ip,
  });
  return { transferId, outId, inId };
}

/** Both original legs of a transfer, the `out` and the `in`. */
export async function transferLegs(tx: Pick<Tx, "select">, transferId: string) {
  return tx
    .select()
    .from(cashEntries)
    .where(
      and(
        eq(cashEntries.sourceType, "transfer"),
        eq(cashEntries.sourceId, transferId),
        sql`${cashEntries.reversesEntryId} is null`,
      ),
    );
}

/**
 * A fix to the books that is not a reversal: a signed `adjustment` entry dated today, with the
 * reason. It is how a closed month is put right, since entries dated in it are refused. Chairman or
 * Vice Chairman only; taking money out needs the account to hold it.
 */
export async function recordAdjustment(
  tx: Tx,
  input: { actor: Who; data: AdjustmentInput; now?: Date; ip?: string | null },
): Promise<{ id: string }> {
  const { actor, data } = input;
  if (actor.role !== "chairman" && actor.role !== "vice_chairman") {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can record an adjustment.");
  }
  const now = input.now ?? new Date();
  await lockFund(tx);
  if (data.direction === "out" && (await accountBalance(tx, data.account)) < data.amountPaise) {
    throw new AppError("insufficient_funds", `There is not enough in ${data.account} for this.`, {
      field: "amountPaise",
    });
  }
  const entryDate = istDate(now);
  const id = await postCash(tx, {
    account: data.account,
    direction: data.direction,
    amountPaise: data.amountPaise,
    category: "adjustment",
    entryDate,
    narration: `Adjustment: ${data.reason}`,
    createdBy: actor.id,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "cashbook.adjustment",
    entityType: "cash_entries",
    entityId: id,
    after: { ...data, entryDate },
    ip: input.ip,
  });
  return { id };
}
