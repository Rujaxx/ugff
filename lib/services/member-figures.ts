import { and, eq, isNull, sum } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { memberAdjustments, paymentAllocations, payments } from "@/lib/db/schema";
import { listLoans } from "@/lib/services/loans";

/** The eight figures on a member's Home. Every one is read from the loan and payment records. */
export interface MemberFigures {
  /** Contributions paid plus money the Chairman added, less money deducted. */
  balancePaise: number;
  /** What was approved, for loans paid out (open or closed). */
  loanTakenPaise: number;
  pendingEmiCount: number;
  pendingEmiPaise: number;
  /** Monthly contributions only: late fees are not counted. */
  contributionsPaidPaise: number;
  applications: number;
  approved: number;
  rejected: number;
}

export async function memberFigures(
  db: Db | Tx,
  memberId: string,
  now: Date,
): Promise<MemberFigures> {
  const [paid] = await db
    .select({ total: sum(paymentAllocations.amountPaise) })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(
      and(
        eq(payments.memberId, memberId),
        eq(payments.status, "verified"),
        eq(paymentAllocations.kind, "due"),
        isNull(paymentAllocations.reversedAt),
      ),
    );
  const contributionsPaidPaise = Number(paid?.total ?? 0);

  const adjustments = await db
    .select({ direction: memberAdjustments.direction, amountPaise: memberAdjustments.amountPaise })
    .from(memberAdjustments)
    .where(eq(memberAdjustments.memberId, memberId));
  const net = adjustments.reduce(
    (total, a) => total + (a.direction === "credit" ? a.amountPaise : -a.amountPaise),
    0,
  );

  const loans = await listLoans(db, { viewer: { id: memberId, role: "member" }, now });
  const paidOut = loans.filter((l) => l.status === "disbursed" || l.status === "closed");
  const pending = paidOut
    .filter((l) => l.status === "disbursed")
    .flatMap((l) => l.installments)
    .filter((i) => i.status !== "paid");

  return {
    balancePaise: contributionsPaidPaise + net,
    loanTakenPaise: paidOut.reduce((total, l) => total + (l.approvedPaise ?? 0), 0),
    pendingEmiCount: pending.length,
    pendingEmiPaise: pending.reduce((total, i) => total + (i.amountPaise - i.paidPaise), 0),
    contributionsPaidPaise,
    applications: loans.length,
    approved: loans.filter((l) => ["approved", "disbursed", "closed"].includes(l.status)).length,
    rejected: loans.filter((l) => l.status === "rejected").length,
  };
}
