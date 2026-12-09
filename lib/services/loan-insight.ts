import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { loanInstallments, loanRepayments } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { listDues, type Viewer } from "@/lib/services/dues";
import { listLoans } from "@/lib/services/loans";
import { memberFigures } from "@/lib/services/member-figures";

/** Read-only views for the people who lend: who is borrowing, and who is behind. */

const isLeader = (viewer: Viewer) => viewer.role === "chairman" || viewer.role === "vice_chairman";
const isStaff = (viewer: Viewer) => viewer.role !== "member";

export interface BorrowerSnapshot {
  /** Contributions paid plus money added, less money deducted. */
  balancePaise: number;
  unpaidDuesPaise: number;
  unpaidLateFeesPaise: number;
  loansTaken: number;
  loansClosed: number;
  /** Installments of earlier loans that were paid after their date. */
  latePaidInstallments: number;
}

/** How many installments of these loans were covered only after their due date. */
async function lateCount(db: Db | Tx, loanIds: string[]): Promise<number> {
  if (loanIds.length === 0) return 0;
  const plan = await db
    .select()
    .from(loanInstallments)
    .where(inArray(loanInstallments.loanId, loanIds))
    .orderBy(asc(loanInstallments.loanId), asc(loanInstallments.seq));
  const paid = await db
    .select({
      loanId: loanRepayments.loanId,
      paidOn: loanRepayments.paidOn,
      amountPaise: loanRepayments.amountPaise,
    })
    .from(loanRepayments)
    .where(and(inArray(loanRepayments.loanId, loanIds), eq(loanRepayments.status, "verified")))
    .orderBy(asc(loanRepayments.paidOn));
  let late = 0;
  for (const loanId of loanIds) {
    let due = 0;
    for (const item of plan.filter((p) => p.loanId === loanId)) {
      due += item.amountPaise;
      let run = 0;
      let coveredOn: string | null = null;
      for (const r of paid.filter((p) => p.loanId === loanId)) {
        run += r.amountPaise;
        if (run >= due) {
          coveredOn = r.paidOn;
          break;
        }
      }
      if (coveredOn !== null && coveredOn > item.dueDate) late += 1;
    }
  }
  return late;
}

/** The borrower's record, for whoever decides their loan. The member never sees this. */
export async function borrowerSnapshot(
  db: Db | Tx,
  viewer: Viewer,
  memberId: string,
  now = new Date(),
): Promise<BorrowerSnapshot> {
  if (!isLeader(viewer)) {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can see this.");
  }
  const figures = await memberFigures(db, memberId, now);
  const dues = await listDues(db, { viewer, memberId, now });
  const loans = await listLoans(db, { viewer, memberId, now });
  const paidOut = loans.filter((l) => l.status === "disbursed" || l.status === "closed");
  return {
    balancePaise: figures.balancePaise,
    unpaidDuesPaise: dues.reduce((n, d) => n + d.balancePaise, 0),
    unpaidLateFeesPaise: dues.reduce((n, d) => n + d.lateFeeOutstandingPaise, 0),
    loansTaken: paidOut.length,
    loansClosed: paidOut.filter((l) => l.status === "closed").length,
    latePaidInstallments: await lateCount(
      db,
      paidOut.map((l) => l.id),
    ),
  };
}

export interface BehindLoan {
  loanId: string;
  memberId: string;
  memberName: string;
  overduePaise: number;
  /** Days since the oldest unpaid installment fell due. */
  daysLate: number;
  nextDue: { dueDate: string; amountPaise: number } | null;
}

/** Running loans with an unpaid installment past its date, the longest overdue first. */
export async function loansBehindSchedule(
  db: Db | Tx,
  viewer: Viewer,
  now = new Date(),
): Promise<BehindLoan[]> {
  if (!isStaff(viewer)) {
    throw new AppError("forbidden", "Only the Chairman, Vice Chairman or Cashier can see this.");
  }
  const loans = await listLoans(db, { viewer, status: "disbursed", now });
  const today = Date.parse(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now),
  );
  return loans
    .filter((l) => l.overduePaise > 0)
    .map((l) => {
      const oldest = l.installments.find((i) => i.status === "overdue")!;
      return {
        loanId: l.id,
        memberId: l.memberId,
        memberName: l.memberName,
        overduePaise: l.overduePaise,
        daysLate: Math.max(1, Math.round((today - Date.parse(oldest.dueDate)) / 86_400_000)),
        nextDue: l.nextDue,
      };
    })
    .sort((a, b) => b.daysLate - a.daysLate);
}
