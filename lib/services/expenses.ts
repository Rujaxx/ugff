import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { approverRoleFor, mayDecide } from "@/lib/approver";
import type { Role } from "@/lib/auth/roles";
import type { Db, Tx } from "@/lib/db/client";
import { corrections, expenses, members } from "@/lib/db/schema";
import { fundBalance } from "@/lib/fund";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { lockFund } from "@/lib/services/cashbook";
import { istDate, type Viewer } from "@/lib/services/dues";
import { holdersOf } from "@/lib/services/loans";
import { notify } from "@/lib/services/notifications";
import { accountFor, nameOf, others, postCash } from "@/lib/services/posted-money";
import { violatedConstraint } from "@/lib/services/setup-chairman";
import { getSettings } from "@/lib/services/settings";
import type {
  ExpenseDecisionInput,
  ExpensePayInput,
  ExpenseStatus,
  ExpenseSubmitInput,
  ExpenseViewStatus,
} from "@/lib/validation/expense.schema";

/**
 * Money the group spends (AT-10): asked for, decided by the approver of ROLE-03, then paid out
 * once, which is the only moment the cash book changes.
 */

export type ExpenseRow = typeof expenses.$inferSelect;

export const expenseLink = (id: string) => `/expenses/${id}`;

const isStaff = (viewer: Viewer) => viewer.role !== "member";

/** Members may ask only while the Chairman has that setting on; everyone else always may. */
export async function maySubmitExpense(db: Db | Tx, viewer: Viewer): Promise<boolean> {
  return isStaff(viewer) || (await getSettings(db)).membersCanSubmitExpenses;
}

async function lockExpense(tx: Tx, id: string): Promise<ExpenseRow> {
  const [row] = await tx.select().from(expenses).where(eq(expenses.id, id)).for("update");
  if (!row) throw new AppError("not_found", "That expense does not exist.");
  return row;
}

function notEnough(): AppError {
  return new AppError("insufficient_funds", "The fund does not hold that much today.");
}

export async function submitExpense(
  tx: Tx,
  input: { actor: Viewer; data: ExpenseSubmitInput; ip?: string | null },
): Promise<ExpenseRow> {
  const { actor, data } = input;
  if (!(await maySubmitExpense(tx, actor))) {
    throw new AppError("forbidden", "Members cannot submit expenses in this group.");
  }
  const { expenseCategories } = await getSettings(tx);
  if (!expenseCategories.includes(data.category)) {
    throw new AppError("invalid_input", "Choose one of the group's categories.", {
      field: "category",
    });
  }
  const [expense] = (await tx
    .insert(expenses)
    .values({ submittedBy: actor.id, ...data })
    .returning()) as [ExpenseRow];
  await audit.log(tx, {
    actorId: actor.id,
    action: "expense.submit",
    entityType: "expenses",
    entityId: expense.id,
    after: { ...data, status: "requested" },
    ip: input.ip,
  });
  const memberName = await nameOf(tx, actor.id);
  const approvers = await holdersOf(tx, approverRoleFor());
  await notify(
    tx,
    approvers.map((memberId) => ({
      memberId,
      type: "expense_requested",
      params: { amountPaise: expense.amountPaise, memberName },
      link: expenseLink(expense.id),
    })),
  );
  return expense;
}

export async function cancelExpense(
  tx: Tx,
  input: { actor: Viewer; expenseId: string; ip?: string | null },
): Promise<ExpenseRow> {
  const expense = await lockExpense(tx, input.expenseId);
  if (expense.submittedBy !== input.actor.id) {
    throw new AppError("forbidden", "Only the person who submitted it can cancel an expense.");
  }
  if (expense.status !== "requested") {
    throw new AppError("wrong_state", "Only an expense that is still waiting can be cancelled.");
  }
  const [updated] = await tx
    .update(expenses)
    .set({ status: "cancelled" })
    .where(eq(expenses.id, expense.id))
    .returning();
  await audit.log(tx, {
    actorId: input.actor.id,
    action: "expense.cancel",
    entityType: "expenses",
    entityId: expense.id,
    before: { status: expense.status },
    after: { status: "cancelled" },
    ip: input.ip,
  });
  return updated!;
}

export async function decideExpense(
  tx: Tx,
  input: {
    actor: Viewer;
    expenseId: string;
    data: ExpenseDecisionInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<ExpenseRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  await lockFund(tx);
  const expense = await lockExpense(tx, input.expenseId);
  const [submitter] = await tx
    .select({ role: members.role, name: members.name })
    .from(members)
    .where(eq(members.id, expense.submittedBy));
  if (expense.submittedBy === actor.id && actor.role !== "chairman") {
    throw new AppError("forbidden", "You cannot decide your own expense.");
  }
  const role = submitter!.role as Role;
  if (!mayDecide(actor, { id: expense.submittedBy, role })) {
    throw new AppError("forbidden", `This expense is for the ${approverRoleFor()} to decide.`);
  }
  if (expense.status !== "requested") {
    throw new AppError("wrong_state", "This expense is no longer waiting for a decision.");
  }
  if (data.decision === "approve" && expense.amountPaise > (await fundBalance(tx))) {
    throw notEnough();
  }

  const status = data.decision === "approve" ? "approved" : "rejected";
  const decisionNote = data.note || null;
  const [updated] = await tx
    .update(expenses)
    .set({ status, decidedBy: actor.id, decidedAt: now, decisionNote })
    .where(eq(expenses.id, expense.id))
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: `expense.${data.decision}`,
    entityType: "expenses",
    entityId: expense.id,
    before: { status: expense.status },
    after: {
      status,
      note: decisionNote,
      ...(expense.submittedBy === actor.id ? { selfDecision: true } : {}),
    },
    ip: input.ip,
  });
  const params = { amountPaise: expense.amountPaise, memberName: submitter!.name };
  const cashiers = status === "approved" ? await holdersOf(tx, "cashier") : [];
  await notify(tx, [
    {
      memberId: expense.submittedBy,
      type: `expense_${status}`,
      params: { ...params, reason: decisionNote },
      link: expenseLink(expense.id),
    },
    ...others(cashiers, actor.id)
      .filter((id) => id !== expense.submittedBy)
      .map((memberId) => ({
        memberId,
        type: "expense_to_pay",
        params,
        link: expenseLink(expense.id),
      })),
  ]);
  return updated!;
}

/** Record that an approved expense was paid outside the app: one `out` entry, once. */
export async function payExpense(
  tx: Tx,
  input: {
    actor: Viewer;
    expenseId: string;
    data: ExpensePayInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<ExpenseRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  if (!isStaff(actor)) {
    throw new AppError("forbidden", "Only the Cashier, Vice Chairman or Chairman can record this.");
  }
  await lockFund(tx);
  const expense = await lockExpense(tx, input.expenseId);
  if (expense.status !== "approved") {
    throw new AppError("wrong_state", "Only an approved expense can be paid.");
  }
  if (data.paidOn > istDate(now) || data.paidOn < istDate(expense.decidedAt!)) {
    throw new AppError("invalid_input", "The date must be between the approval and today.", {
      field: "paidOn",
    });
  }
  if (expense.amountPaise > (await fundBalance(tx))) throw notEnough();

  const reference = data.reference ?? null;
  const duplicate = () =>
    new AppError("duplicate_payment", "An expense with this method and reference already exists.", {
      field: "reference",
    });
  if (reference) {
    const [same] = await tx
      .select({ id: expenses.id })
      .from(expenses)
      .where(and(eq(expenses.method, data.method), eq(expenses.reference, reference)))
      .limit(1);
    if (same) throw duplicate();
  }
  let updated: ExpenseRow;
  try {
    [updated] = (await tx
      .update(expenses)
      .set({
        status: "paid",
        paidBy: actor.id,
        paidOn: data.paidOn,
        method: data.method,
        reference,
      })
      .where(eq(expenses.id, expense.id))
      .returning()) as [ExpenseRow];
  } catch (error) {
    if (violatedConstraint(error) === "expenses_method_reference_key") throw duplicate();
    throw error;
  }
  await postCash(tx, {
    account: accountFor(data.method),
    direction: "out",
    amountPaise: expense.amountPaise,
    category: "expense",
    sourceType: "expense",
    sourceId: expense.id,
    entryDate: data.paidOn,
    narration: `Expense: ${expense.category}`,
    createdBy: actor.id,
  });
  await audit.log(tx, {
    actorId: actor.id,
    action: "expense.pay",
    entityType: "expenses",
    entityId: expense.id,
    before: { status: expense.status },
    after: { status: "paid", method: data.method, reference, paidOn: data.paidOn },
    ip: input.ip,
  });
  const memberName = await nameOf(tx, expense.submittedBy);
  await notify(
    tx,
    others([expense.submittedBy, expense.decidedBy], actor.id).map((memberId) => ({
      memberId,
      type: "expense_paid",
      params: { amountPaise: expense.amountPaise, memberName },
      link: expenseLink(expense.id),
    })),
  );
  return updated;
}

export interface ExpenseItem {
  id: string;
  submittedBy: string;
  submitterName: string;
  category: string;
  amountPaise: number;
  purpose: string;
  status: ExpenseViewStatus;
  createdAt: Date;
  /** Staff only, for expenses still to be paid: does the fund cover it today? */
  fundsAvailable: boolean | null;
}

/**
 * Paid expenses that a correction has reversed. The expense row itself is left as it was; it
 * reads as "reversed" everywhere from this.
 */
async function reversedAmong(db: Db | Tx, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: corrections.targetId })
    .from(corrections)
    .where(
      and(
        eq(corrections.targetType, "expense"),
        eq(corrections.status, "approved"),
        inArray(corrections.targetId, ids),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

const toItem = (
  row: ExpenseRow,
  submitterName: string,
  balance: number | null,
  reversed: boolean,
): ExpenseItem => ({
  id: row.id,
  submittedBy: row.submittedBy,
  submitterName,
  category: row.category,
  amountPaise: row.amountPaise,
  purpose: row.purpose,
  status: reversed ? "reversed" : (row.status as ExpenseStatus),
  createdAt: row.createdAt,
  fundsAvailable:
    balance !== null && (row.status === "requested" || row.status === "approved")
      ? balance >= row.amountPaise
      : null,
});

/** Expenses, newest first. Staff see everyone's; a member sees only their own. */
export async function listExpenses(
  db: Db | Tx,
  input: { viewer: Viewer; status?: ExpenseStatus; category?: string; period?: string },
): Promise<ExpenseItem[]> {
  const where = and(
    isStaff(input.viewer) ? undefined : eq(expenses.submittedBy, input.viewer.id),
    input.status ? eq(expenses.status, input.status) : undefined,
    input.category ? eq(expenses.category, input.category) : undefined,
    input.period
      ? sql`to_char(${expenses.createdAt} at time zone 'Asia/Kolkata', 'YYYY-MM') = ${input.period}`
      : undefined,
  );
  const rows = await db
    .select({ e: expenses, name: members.name })
    .from(expenses)
    .innerJoin(members, eq(members.id, expenses.submittedBy))
    .where(where)
    .orderBy(desc(expenses.createdAt), desc(expenses.id));
  const balance = isStaff(input.viewer) ? await fundBalance(db) : null;
  const reversed = await reversedAmong(
    db,
    rows.map((r) => r.e.id),
  );
  return rows
    .map(({ e, name }) => toItem(e, name, balance, reversed.has(e.id)))
    .filter((item) => !input.status || item.status === input.status);
}

export interface ExpenseDetail extends ExpenseItem {
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  paidBy: string | null;
  paidOn: string | null;
  method: string | null;
  reference: string | null;
  /** Who is to decide it (ROLE-03). */
  approverRole: "vice_chairman" | "chairman";
  /** Staff only: cash plus bank today. */
  fundBalancePaise: number | null;
  viewer: { isSubmitter: boolean; canCancel: boolean; canDecide: boolean; canPay: boolean };
}

export async function getExpense(
  db: Db | Tx,
  viewer: Viewer,
  expenseId: string,
): Promise<ExpenseDetail> {
  const decider = alias(members, "decider");
  const payer = alias(members, "payer");
  const [row] = await db
    .select({
      e: expenses,
      name: members.name,
      role: members.role,
      deciderName: decider.name,
      payerName: payer.name,
    })
    .from(expenses)
    .innerJoin(members, eq(members.id, expenses.submittedBy))
    .leftJoin(decider, eq(decider.id, expenses.decidedBy))
    .leftJoin(payer, eq(payer.id, expenses.paidBy))
    .where(eq(expenses.id, expenseId))
    .limit(1);
  if (!row || (!isStaff(viewer) && row.e.submittedBy !== viewer.id)) {
    throw new AppError("not_found", "That expense does not exist.");
  }
  const { e } = row;
  const balance = isStaff(viewer) ? await fundBalance(db) : null;
  const submitter = { id: e.submittedBy, role: row.role as Role };
  return {
    ...toItem(e, row.name, balance, (await reversedAmong(db, [e.id])).has(e.id)),
    decidedBy: row.deciderName,
    decidedAt: e.decidedAt,
    decisionNote: e.decisionNote,
    paidBy: row.payerName,
    paidOn: e.paidOn,
    method: e.method,
    reference: e.reference,
    approverRole: approverRoleFor(),
    fundBalancePaise: balance,
    viewer: {
      isSubmitter: e.submittedBy === viewer.id,
      canCancel: e.status === "requested" && e.submittedBy === viewer.id,
      canDecide: e.status === "requested" && mayDecide(viewer, submitter),
      canPay: e.status === "approved" && isStaff(viewer),
    },
  };
}
