import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { members, periodClosings } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { lockFund } from "@/lib/services/cashbook";
import { istDate, type Viewer } from "@/lib/services/dues";
import { notify } from "@/lib/services/notifications";
import { periodBounds } from "@/lib/services/period-lock";
import { others } from "@/lib/services/posted-money";
import type { PrepareClosingInput } from "@/lib/validation/closing.schema";

type Executor = Db | Tx;
type Row = typeof periodClosings.$inferSelect;

export type ClosingStatus = "none" | "draft" | "submitted" | "closed";

export interface ClosingFigures {
  openingCashPaise: number;
  openingBankPaise: number;
  inCashPaise: number;
  inBankPaise: number;
  outCashPaise: number;
  outBankPaise: number;
  /** Receipts and payments with the moves between cash and bank left out. */
  receiptsPaise: number;
  paymentsPaise: number;
  expectedCashPaise: number;
  expectedBankPaise: number;
}

export interface ClosingDetail {
  period: string;
  status: ClosingStatus;
  /** The month is over (or today is its last day), so it can be prepared and closed. */
  ended: boolean;
  figures: ClosingFigures;
  openingPaise: number;
  expectedPaise: number;
  countedCashPaise: number | null;
  countedBankPaise: number | null;
  /** Counted minus expected; null until something is counted. */
  cashDifferencePaise: number | null;
  bankDifferencePaise: number | null;
  differenceNote: string | null;
  preparedBy: { id: string; name: string } | null;
  submittedBy: { id: string; name: string } | null;
  reviewedBy: { id: string; name: string } | null;
  closedAt: string | null;
}

const num = (value: unknown) => Number(value ?? 0);

function requireStaff(viewer: Viewer): void {
  if (viewer.role === "member") {
    throw new AppError("forbidden", "Monthly closing is not open to members.");
  }
}

function requireDecider(viewer: Viewer): void {
  if (viewer.role !== "chairman" && viewer.role !== "vice_chairman") {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can confirm a closing.");
  }
}

/**
 * The month's figures from the cash book. What was in each account before the month (and any
 * opening balance entered in it) is the opening; the rest of the month's entries are what came
 * in and went out. Opening + in − out is the expected closing, per account.
 */
export async function computeFigures(db: Executor, period: string): Promise<ClosingFigures> {
  const { start, end } = periodBounds(period);
  const signed = sql`case direction when 'in' then amount_paise else -amount_paise end`;
  const before = sql`(entry_date < ${start} or category = 'opening')`;
  const within = sql`(entry_date >= ${start} and category <> 'opening')`;
  const rows = (
    await db.execute(
      sql`select account,
            coalesce(sum(${signed}) filter (where ${before}), 0) as opening,
            coalesce(sum(amount_paise) filter (where ${within} and direction = 'in'), 0) as total_in,
            coalesce(sum(amount_paise) filter (where ${within} and direction = 'out'), 0) as total_out,
            coalesce(sum(amount_paise) filter
              (where ${within} and direction = 'in' and category <> 'transfer'), 0) as receipts,
            coalesce(sum(amount_paise) filter
              (where ${within} and direction = 'out' and category <> 'transfer'), 0) as payments
          from cash_entries
          where entry_date <= ${end} or category = 'opening'
          group by account`,
    )
  ).rows as Record<string, unknown>[];
  const of = (account: string) => rows.find((r) => r.account === account) ?? {};
  const cash = of("cash");
  const bank = of("bank");
  return {
    openingCashPaise: num(cash.opening),
    openingBankPaise: num(bank.opening),
    inCashPaise: num(cash.total_in),
    inBankPaise: num(bank.total_in),
    outCashPaise: num(cash.total_out),
    outBankPaise: num(bank.total_out),
    receiptsPaise: num(cash.receipts) + num(bank.receipts),
    paymentsPaise: num(cash.payments) + num(bank.payments),
    expectedCashPaise: num(cash.opening) + num(cash.total_in) - num(cash.total_out),
    expectedBankPaise: num(bank.opening) + num(bank.total_in) - num(bank.total_out),
  };
}

const figuresOf = (row: Row): ClosingFigures => ({
  openingCashPaise: row.openingCashPaise,
  openingBankPaise: row.openingBankPaise,
  inCashPaise: row.inCashPaise,
  inBankPaise: row.inBankPaise,
  outCashPaise: row.outCashPaise,
  outBankPaise: row.outBankPaise,
  receiptsPaise: row.receiptsPaise,
  paymentsPaise: row.paymentsPaise,
  expectedCashPaise: row.expectedCashPaise,
  expectedBankPaise: row.expectedBankPaise,
});

const sameFigures = (a: ClosingFigures, b: ClosingFigures) =>
  (Object.keys(a) as (keyof ClosingFigures)[]).every((key) => a[key] === b[key]);

/** The month is over, or today is its last day. */
const hasEnded = (period: string, now: Date) => periodBounds(period).end <= istDate(now);

async function nameOf(db: Executor, id: string | null) {
  if (!id) return null;
  const [row] = await db
    .select({ id: members.id, name: members.name })
    .from(members)
    .where(eq(members.id, id));
  return row ?? null;
}

async function detailOf(
  db: Executor,
  period: string,
  row: Row | undefined,
  now: Date,
): Promise<ClosingDetail> {
  const figures = row?.status === "closed" ? figuresOf(row) : await computeFigures(db, period);
  const countedCash = row?.countedCashPaise ?? null;
  const countedBank = row?.countedBankPaise ?? null;
  return {
    period,
    status: (row?.status as ClosingStatus | undefined) ?? "none",
    ended: hasEnded(period, now),
    figures,
    openingPaise: figures.openingCashPaise + figures.openingBankPaise,
    expectedPaise: figures.expectedCashPaise + figures.expectedBankPaise,
    countedCashPaise: countedCash,
    countedBankPaise: countedBank,
    cashDifferencePaise: countedCash === null ? null : countedCash - figures.expectedCashPaise,
    bankDifferencePaise: countedBank === null ? null : countedBank - figures.expectedBankPaise,
    differenceNote: row?.differenceNote ?? null,
    preparedBy: await nameOf(db, row?.preparedBy ?? null),
    submittedBy: await nameOf(db, row?.submittedBy ?? null),
    reviewedBy: await nameOf(db, row?.reviewedBy ?? null),
    closedAt: row?.closedAt ? row.closedAt.toISOString() : null,
  };
}

const rowOf = async (db: Executor, period: string) =>
  (await db.select().from(periodClosings).where(eq(periodClosings.period, period)))[0];

/** Every month from the first cash entry to now, newest first, with where its closing stands. */
export async function listClosings(
  db: Executor,
  input: { viewer: Viewer; now?: Date },
): Promise<{ period: string; status: ClosingStatus; ended: boolean; closedAt: string | null }[]> {
  requireStaff(input.viewer);
  const now = input.now ?? new Date();
  const [first] = (
    await db.execute(sql`select to_char(min(entry_date), 'YYYY-MM') as period from cash_entries`)
  ).rows as { period: string | null }[];
  if (!first?.period) return [];
  const rows = await db.select().from(periodClosings).orderBy(desc(periodClosings.period));
  const byPeriod = new Map(rows.map((r) => [r.period, r]));
  const thisMonth = istDate(now).slice(0, 7);
  const out: { period: string; status: ClosingStatus; ended: boolean; closedAt: string | null }[] =
    [];
  let [y, m] = thisMonth.split("-").map(Number) as [number, number];
  for (;;) {
    const period = `${y}-${String(m).padStart(2, "0")}`;
    if (period < first.period) break;
    const row = byPeriod.get(period);
    out.push({
      period,
      status: (row?.status as ClosingStatus | undefined) ?? "none",
      ended: hasEnded(period, now),
      closedAt: row?.closedAt ? row.closedAt.toISOString() : null,
    });
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

export async function getClosing(
  db: Executor,
  input: { viewer: Viewer; period: string; now?: Date },
): Promise<ClosingDetail> {
  requireStaff(input.viewer);
  return detailOf(db, input.period, await rowOf(db, input.period), input.now ?? new Date());
}

const notEnded = () =>
  new AppError("wrong_state", "A month can be closed once it has ended.", { field: "period" });

/** Save what was counted: the month goes (back) to a draft with today's figures. */
export async function prepareClosing(
  tx: Tx,
  input: {
    actor: Viewer;
    period: string;
    data: PrepareClosingInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<ClosingDetail> {
  const { actor, period, data } = input;
  requireStaff(actor);
  const now = input.now ?? new Date();
  await lockFund(tx);
  if (!hasEnded(period, now)) throw notEnded();
  const existing = await rowOf(tx, period);
  if (existing?.status === "closed") {
    throw new AppError("wrong_state", "This month is already closed.");
  }
  const figures = await computeFigures(tx, period);
  const values = {
    ...figures,
    status: "draft",
    countedCashPaise: data.countedCashPaise,
    countedBankPaise: data.countedBankPaise,
    differenceNote: data.note || null,
    preparedBy: actor.id,
    submittedBy: null,
    submittedAt: null,
    updatedAt: now,
  };
  const [saved] = existing
    ? await tx
        .update(periodClosings)
        .set(values)
        .where(eq(periodClosings.id, existing.id))
        .returning()
    : await tx
        .insert(periodClosings)
        .values({ period, ...values })
        .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "closing.prepare",
    entityType: "period_closings",
    entityId: saved!.id,
    before: existing ? { status: existing.status } : null,
    after: {
      period,
      countedCashPaise: data.countedCashPaise,
      countedBankPaise: data.countedBankPaise,
      expectedCashPaise: figures.expectedCashPaise,
      expectedBankPaise: figures.expectedBankPaise,
    },
    ip: input.ip,
  });
  return detailOf(tx, period, saved, now);
}

/** People who hear about a closing: the active Chairman, Vice Chairman and Cashier. */
async function staffIds(tx: Tx, roles: string[]): Promise<string[]> {
  const rows = await tx
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.status, "active"),
        or(
          inArray(members.role, roles),
          sql`exists (select 1 from member_roles mr where mr.member_id = ${members.id} and mr.role in (${sql.join(
            roles.map((r) => sql`${r}`),
            sql`, `,
          )}))`,
        ),
      ),
    );
  return rows.map((r) => r.id);
}

/** Send the prepared month for confirmation. A difference from the expected balance needs a note. */
export async function submitClosing(
  tx: Tx,
  input: { actor: Viewer; period: string; now?: Date; ip?: string | null },
): Promise<ClosingDetail> {
  const { actor, period } = input;
  requireStaff(actor);
  const now = input.now ?? new Date();
  await lockFund(tx);
  const row = await rowOf(tx, period);
  if (!row || row.status !== "draft") {
    throw new AppError("wrong_state", "Save what was counted first, then submit.");
  }
  const figures = await computeFigures(tx, period);
  const cashDiff = row.countedCashPaise! - figures.expectedCashPaise;
  const bankDiff = row.countedBankPaise! - figures.expectedBankPaise;
  if ((cashDiff !== 0 || bankDiff !== 0) && !row.differenceNote) {
    throw new AppError("invalid_input", "Explain the difference in a note before submitting.", {
      field: "note",
    });
  }
  const [saved] = await tx
    .update(periodClosings)
    .set({
      ...figures,
      status: "submitted",
      submittedBy: actor.id,
      submittedAt: now,
      updatedAt: now,
    })
    .where(eq(periodClosings.id, row.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "closing.submit",
    entityType: "period_closings",
    entityId: row.id,
    before: { status: "draft" },
    after: { status: "submitted", period, cashDiffPaise: cashDiff, bankDiffPaise: bankDiff },
    ip: input.ip,
  });
  const deciders = others(await staffIds(tx, ["chairman", "vice_chairman"]), actor.id);
  await notify(
    tx,
    deciders.map((memberId) => ({
      memberId,
      type: "closing_submitted",
      params: { period },
      link: `/closing/${period}`,
    })),
  );
  return detailOf(tx, period, saved, now);
}

/** Close the month: Chairman or Vice Chairman, never the one who prepared or submitted it. */
export async function confirmClosing(
  tx: Tx,
  input: { actor: Viewer; period: string; now?: Date; ip?: string | null },
): Promise<ClosingDetail> {
  const { actor, period } = input;
  requireDecider(actor);
  const now = input.now ?? new Date();
  await lockFund(tx);
  // Nothing may be added to the cash book while the figures are checked and the month closes.
  await tx.execute(sql`lock table cash_entries in share row exclusive mode`);
  const row = await rowOf(tx, period);
  if (!row || row.status !== "submitted") {
    throw new AppError("wrong_state", "This month is not waiting for confirmation.");
  }
  if (row.preparedBy === actor.id || row.submittedBy === actor.id) {
    throw new AppError("self_approval", "Someone else must confirm a closing you prepared.");
  }
  const figures = await computeFigures(tx, period);
  if (!sameFigures(figures, figuresOf(row))) {
    throw new AppError(
      "wrong_state",
      "The month's entries changed after it was submitted. Prepare it again.",
    );
  }
  const [saved] = await tx
    .update(periodClosings)
    .set({ status: "closed", reviewedBy: actor.id, closedAt: now, updatedAt: now })
    .where(eq(periodClosings.id, row.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "closing.confirm",
    entityType: "period_closings",
    entityId: row.id,
    before: { status: "submitted" },
    after: {
      status: "closed",
      period,
      expectedCashPaise: figures.expectedCashPaise,
      expectedBankPaise: figures.expectedBankPaise,
    },
    ip: input.ip,
  });
  const everyone = others(await staffIds(tx, ["chairman", "vice_chairman", "cashier"]), actor.id);
  await notify(
    tx,
    everyone.map((memberId) => ({
      memberId,
      type: "closing_complete",
      params: { period },
      link: `/closing/${period}`,
    })),
  );
  return detailOf(tx, period, saved, now);
}
