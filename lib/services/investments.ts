import { desc, eq, sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { investmentEvents, investments, members } from "@/lib/db/schema";
import { fundBalance } from "@/lib/fund";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { accountBalance } from "@/lib/services/cash-moves";
import { lockFund } from "@/lib/services/cashbook";
import { istDate, type Viewer } from "@/lib/services/dues";
import { postCash, requireDecider } from "@/lib/services/posted-money";
import type {
  InvestmentCloseInput,
  InvestmentCreateInput,
  InvestmentReturnInput,
  InvestmentValueInput,
} from "@/lib/validation/investment.schema";

export type InvestmentRow = typeof investments.$inferSelect;
export type InvestmentEventRow = typeof investmentEvents.$inferSelect;

type Ctx = { actor: Viewer; now?: Date; ip?: string | null };

/** The money went out of the fund; `fundBalance` ignores nothing, so this is a plain check. */
async function loadForUpdate(tx: Tx, id: string): Promise<InvestmentRow> {
  const [row] = await tx.select().from(investments).where(eq(investments.id, id)).for("update");
  if (!row) throw new AppError("not_found", "That investment does not exist.");
  return row;
}

/**
 * Invest the group's money: one cash `out` entry (category investment), checked against the
 * fund and the chosen account under the fund lock. Several investments can be open at once.
 */
export async function createInvestment(
  tx: Tx,
  input: Ctx & { data: InvestmentCreateInput },
): Promise<InvestmentRow> {
  const { actor, data } = input;
  requireDecider(actor);
  const now = input.now ?? new Date();
  if (data.investedOn > istDate(now)) {
    throw new AppError("invalid_input", "The date cannot be in the future.", {
      field: "investedOn",
    });
  }
  if (data.maturesOn && data.maturesOn < data.investedOn) {
    throw new AppError("invalid_input", "It cannot mature before it starts.", {
      field: "maturesOn",
    });
  }
  await lockFund(tx);
  if (
    data.amountPaise > (await fundBalance(tx)) ||
    data.amountPaise > (await accountBalance(tx, data.account))
  ) {
    throw new AppError("insufficient_funds", `There is not enough in ${data.account} for this.`, {
      field: "amountPaise",
    });
  }
  const investmentId = crypto.randomUUID();
  const entryId = await postCash(tx, {
    account: data.account,
    direction: "out",
    amountPaise: data.amountPaise,
    category: "investment",
    sourceType: "investment",
    sourceId: investmentId,
    entryDate: data.investedOn,
    narration: `Investment: ${data.name}`,
    createdBy: actor.id,
  });
  const [row] = await tx
    .insert(investments)
    .values({
      id: investmentId,
      kind: data.kind,
      name: data.name,
      amountPaise: data.amountPaise,
      account: data.account,
      investedOn: data.investedOn,
      maturesOn: data.maturesOn ?? null,
      cashEntryId: entryId,
      createdBy: actor.id,
    })
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: "investment.create",
    entityType: "investments",
    entityId: investmentId,
    after: {
      kind: data.kind,
      name: data.name,
      amountPaise: data.amountPaise,
      account: data.account,
      investedOn: data.investedOn,
      maturesOn: data.maturesOn ?? null,
    },
    ip: input.ip,
  });
  return row!;
}

/** Note what an open or closed investment is worth today. Audited; the cash book does not move. */
export async function updateValue(
  tx: Tx,
  input: Ctx & { investmentId: string; data: InvestmentValueInput },
): Promise<InvestmentRow> {
  requireDecider(input.actor);
  const row = await loadForUpdate(tx, input.investmentId);
  await tx.insert(investmentEvents).values({
    investmentId: row.id,
    kind: "value",
    amountPaise: input.data.valuePaise,
    note: input.data.note ?? null,
    createdBy: input.actor.id,
  });
  const [after] = await tx
    .update(investments)
    .set({ valuePaise: input.data.valuePaise })
    .where(eq(investments.id, row.id))
    .returning();
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "investment.value",
    entityType: "investments",
    entityId: row.id,
    before: { valuePaise: row.valuePaise },
    after: { valuePaise: input.data.valuePaise, note: input.data.note ?? null },
    ip: input.ip,
  });
  return after!;
}

/** Money came back from it, in part or in full: one cash `in` entry (category investment_return). */
export async function recordReturn(
  tx: Tx,
  input: Ctx & { investmentId: string; data: InvestmentReturnInput },
): Promise<{ investment: InvestmentRow; eventId: string }> {
  const { actor, data } = input;
  requireDecider(actor);
  const now = input.now ?? new Date();
  if (data.receivedOn > istDate(now)) {
    throw new AppError("invalid_input", "The date cannot be in the future.", {
      field: "receivedOn",
    });
  }
  await lockFund(tx);
  const row = await loadForUpdate(tx, input.investmentId);
  if (data.receivedOn < row.investedOn) {
    throw new AppError("invalid_input", "It cannot come back before it was invested.", {
      field: "receivedOn",
    });
  }
  const eventId = crypto.randomUUID();
  const entryId = await postCash(tx, {
    account: data.account,
    direction: "in",
    amountPaise: data.amountPaise,
    category: "investment_return",
    sourceType: "investment_event",
    sourceId: eventId,
    entryDate: data.receivedOn,
    narration: `Return from ${row.name}`,
    createdBy: actor.id,
  });
  await tx.insert(investmentEvents).values({
    id: eventId,
    investmentId: row.id,
    kind: "return",
    amountPaise: data.amountPaise,
    note: data.note ?? null,
    cashEntryId: entryId,
    createdBy: actor.id,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "investment.return",
    entityType: "investments",
    entityId: row.id,
    after: {
      amountPaise: data.amountPaise,
      account: data.account,
      receivedOn: data.receivedOn,
      status: row.status,
    },
    ip: input.ip,
  });
  return { investment: row, eventId };
}

/** Close an open investment. Returns can still be recorded against it afterwards. */
export async function closeInvestment(
  tx: Tx,
  input: Ctx & { investmentId: string; data: InvestmentCloseInput },
): Promise<InvestmentRow> {
  requireDecider(input.actor);
  const now = input.now ?? new Date();
  const row = await loadForUpdate(tx, input.investmentId);
  if (row.status !== "open") {
    throw new AppError("wrong_state", "That investment is already closed.");
  }
  await tx.insert(investmentEvents).values({
    investmentId: row.id,
    kind: "close",
    note: input.data.note ?? null,
    createdBy: input.actor.id,
  });
  const [after] = await tx
    .update(investments)
    .set({ status: "closed", closedAt: now, closedBy: input.actor.id })
    .where(eq(investments.id, row.id))
    .returning();
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "investment.close",
    entityType: "investments",
    entityId: row.id,
    before: { status: "open" },
    after: { status: "closed", note: input.data.note ?? null },
    ip: input.ip,
  });
  return after!;
}

export interface InvestmentItem {
  id: string;
  kind: string;
  name: string;
  amountPaise: number;
  account: string;
  investedOn: string;
  maturesOn: string | null;
  status: "open" | "closed";
  valuePaise: number | null;
  returnedPaise: number;
  /** Money received less money put in, once it is closed; null while open. */
  profitPaise: number | null;
  closedAt: Date | null;
}

const toItem = (row: InvestmentRow, returnedPaise: number): InvestmentItem => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  amountPaise: row.amountPaise,
  account: row.account,
  investedOn: row.investedOn,
  maturesOn: row.maturesOn,
  status: row.status as "open" | "closed",
  valuePaise: row.valuePaise,
  returnedPaise,
  profitPaise: row.status === "closed" ? returnedPaise - row.amountPaise : null,
  closedAt: row.closedAt,
});

async function returnedByInvestment(db: Db | Tx): Promise<Map<string, number>> {
  const rows = await db
    .select({
      id: investmentEvents.investmentId,
      total: sql<string>`coalesce(sum(${investmentEvents.amountPaise}), 0)`,
    })
    .from(investmentEvents)
    .where(eq(investmentEvents.kind, "return"))
    .groupBy(investmentEvents.investmentId);
  return new Map(rows.map((r) => [r.id, Number(r.total)]));
}

/** Staff read the list. A member is refused: they see only the group total. */
export async function listInvestments(
  db: Db | Tx,
  input: { viewer: Viewer },
): Promise<InvestmentItem[]> {
  if (input.viewer.role === "member") {
    throw new AppError("forbidden", "Members see only the invested total.");
  }
  const [rows, returned] = await Promise.all([
    db
      .select()
      .from(investments)
      .orderBy(desc(investments.investedOn), desc(investments.createdAt)),
    returnedByInvestment(db),
  ]);
  return rows.map((r) => toItem(r, returned.get(r.id) ?? 0));
}

export interface InvestmentDetail extends InvestmentItem {
  createdByName: string;
  events: (InvestmentEventRow & { byName: string })[];
}

export async function getInvestment(
  db: Db | Tx,
  input: { viewer: Viewer; id: string },
): Promise<InvestmentDetail> {
  if (input.viewer.role === "member") {
    throw new AppError("forbidden", "Members see only the invested total.");
  }
  const [row] = await db.select().from(investments).where(eq(investments.id, input.id));
  if (!row) throw new AppError("not_found", "That investment does not exist.");
  const [creator] = await db
    .select({ name: members.name })
    .from(members)
    .where(eq(members.id, row.createdBy));
  const events = await db
    .select({ e: investmentEvents, byName: members.name })
    .from(investmentEvents)
    .innerJoin(members, eq(members.id, investmentEvents.createdBy))
    .where(eq(investmentEvents.investmentId, row.id))
    .orderBy(desc(investmentEvents.createdAt));
  const returned = events
    .filter((x) => x.e.kind === "return")
    .reduce((total, x) => total + (x.e.amountPaise ?? 0), 0);
  return {
    ...toItem(row, returned),
    createdByName: creator?.name ?? "",
    events: events.map((x) => ({ ...x.e, byName: x.byName })),
  };
}

/** What is invested in open investments (the amounts put in), for everyone including members. */
export async function investedTotal(db: Db | Tx): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${investments.amountPaise}), 0)` })
    .from(investments)
    .where(eq(investments.status, "open"));
  return Number(row?.total ?? 0);
}
