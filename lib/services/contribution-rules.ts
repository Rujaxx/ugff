import { and, eq, isNull, or } from "drizzle-orm";
import { currentPeriod, monthKey } from "@/lib/dates";
import type { Db, Tx } from "@/lib/db/client";
import { contributionRules, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";

export interface RuleRow {
  /** Null is the group default. */
  memberId: string | null;
  amountPaise: number;
  /** YYYY-MM-DD, the first of a month. */
  effectiveFrom: string;
}

/**
 * The amount a member owes for a month (YYYY-MM): their own latest rule on or before that
 * month; failing that, the group default's latest rule on or before it; failing that, null
 * (no amount set, which the Chairman is warned about).
 */
export function resolveAmount(rules: RuleRow[], memberId: string, period: string): number | null {
  const first = `${period}-01`;
  const latest = (own: boolean) =>
    rules
      .filter(
        (rule) =>
          (own ? rule.memberId === memberId : rule.memberId === null) &&
          rule.effectiveFrom <= first,
      )
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return (latest(true) ?? latest(false))?.amountPaise ?? null;
}

/** The amount one member owes for a month, or null when none is set. */
export async function contributionFor(
  db: Db | Tx,
  memberId: string,
  period: string,
): Promise<number | null> {
  const rules = await db
    .select({
      memberId: contributionRules.memberId,
      amountPaise: contributionRules.amountPaise,
      effectiveFrom: contributionRules.effectiveFrom,
    })
    .from(contributionRules)
    .where(or(eq(contributionRules.memberId, memberId), isNull(contributionRules.memberId)));
  return resolveAmount(rules, memberId, period);
}

/** Every rule, for working out many members at once. */
export async function allRules(db: Db | Tx): Promise<RuleRow[]> {
  return db
    .select({
      memberId: contributionRules.memberId,
      amountPaise: contributionRules.amountPaise,
      effectiveFrom: contributionRules.effectiveFrom,
    })
    .from(contributionRules);
}

/**
 * Set what a member owes from a month on. The month must be the first of a month and not in the
 * past (IST). A rule already set for the same member and month is replaced. Dues that already
 * exist are never touched: a new amount applies to dues created after it.
 */
export async function setContributionRule(
  tx: Tx,
  input: {
    memberId: string;
    amountPaise: number;
    effectiveFrom: string;
    actorId: string;
    /** Set when the change is one of a bulk change. */
    batchId?: string;
    now?: Date;
    ip?: string | null;
  },
): Promise<void> {
  const now = input.now ?? new Date();
  const thisMonth = `${monthKey(currentPeriod(now))}-01`;
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(input.effectiveFrom)) {
    throw new AppError("invalid_input", "Choose the first day of a month.", {
      field: "effectiveFrom",
    });
  }
  if (input.effectiveFrom < thisMonth) {
    throw new AppError("invalid_input", "The amount cannot start in a past month.", {
      field: "effectiveFrom",
    });
  }
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new AppError("invalid_input", "Enter an amount above zero.", { field: "amountPaise" });
  }

  const [member] = await tx
    .select({ id: members.id, status: members.status })
    .from(members)
    .where(eq(members.id, input.memberId))
    .for("update");
  if (!member) throw new AppError("not_found", "That member does not exist.");
  if (member.status === "inactive") {
    throw new AppError("wrong_state", "An inactive member has no contribution amount.");
  }

  const [existing] = await tx
    .select()
    .from(contributionRules)
    .where(
      and(
        eq(contributionRules.memberId, member.id),
        eq(contributionRules.effectiveFrom, input.effectiveFrom),
      ),
    );
  if (existing) {
    await tx
      .update(contributionRules)
      .set({ amountPaise: input.amountPaise, createdBy: input.actorId })
      .where(eq(contributionRules.id, existing.id));
  } else {
    await tx.insert(contributionRules).values({
      memberId: member.id,
      amountPaise: input.amountPaise,
      effectiveFrom: input.effectiveFrom,
      createdBy: input.actorId,
    });
  }
  await audit.log(tx, {
    actorId: input.actorId,
    action: "contribution_rule.set",
    entityType: "members",
    entityId: member.id,
    before: existing ? { amountPaise: existing.amountPaise } : null,
    after: {
      amountPaise: input.amountPaise,
      effectiveFrom: input.effectiveFrom,
      ...(input.batchId ? { batchId: input.batchId } : {}),
    },
    ip: input.ip,
  });
}
