import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { memberAdjustments, members } from "@/lib/db/schema";
import { fundBalance } from "@/lib/fund";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { accountBalance } from "@/lib/services/cash-moves";
import { lockFund } from "@/lib/services/cashbook";
import { istDate, type Viewer } from "@/lib/services/dues";
import { notify } from "@/lib/services/notifications";
import { postCash, requireDecider } from "@/lib/services/posted-money";
import type { AdjustAccountInput } from "@/lib/validation/payment-amend.schema";

export type AdjustmentRow = typeof memberAdjustments.$inferSelect;

/**
 * Add to or deduct from a member's account, with a reason. One cash entry (category
 * adjustment) moves the money, so the books still add up; the row is insert-only and a mistake
 * is put right with another row. Chairman and Vice Chairman only.
 */
export async function adjustAccount(
  tx: Tx,
  input: {
    actor: Viewer;
    memberId: string;
    data: AdjustAccountInput;
    now?: Date;
    ip?: string | null;
  },
): Promise<AdjustmentRow> {
  const now = input.now ?? new Date();
  const { actor, data } = input;
  requireDecider(actor);
  await lockFund(tx);
  const [member] = await tx
    .select({ id: members.id, status: members.status, name: members.name })
    .from(members)
    .where(eq(members.id, input.memberId));
  if (!member) throw new AppError("not_found", "That member does not exist.");
  if (member.status !== "active") {
    throw new AppError("wrong_state", "Only an active member's account can be adjusted.");
  }
  if (
    data.direction === "debit" &&
    (data.amountPaise > (await fundBalance(tx)) ||
      data.amountPaise > (await accountBalance(tx, data.account)))
  ) {
    throw new AppError("insufficient_funds", "The fund does not hold that much today.", {
      field: "amountPaise",
    });
  }
  const adjustmentId = randomUUID();
  const entryId = await postCash(tx, {
    account: data.account,
    direction: data.direction === "credit" ? "in" : "out",
    amountPaise: data.amountPaise,
    category: "adjustment",
    sourceType: "member_adjustment",
    sourceId: adjustmentId,
    entryDate: istDate(now),
    narration: `${data.direction === "credit" ? "Added to" : "Deducted from"} ${member.name}: ${data.reason}`,
    createdBy: actor.id,
  });
  const [row] = await tx
    .insert(memberAdjustments)
    .values({
      id: adjustmentId,
      memberId: member.id,
      direction: data.direction,
      amountPaise: data.amountPaise,
      reason: data.reason,
      account: data.account,
      createdBy: actor.id,
      cashEntryId: entryId,
    })
    .returning();
  await audit.log(tx, {
    actorId: actor.id,
    action: data.direction === "credit" ? "account.credit" : "account.debit",
    entityType: "member_adjustments",
    entityId: adjustmentId,
    after: {
      memberId: member.id,
      direction: data.direction,
      amountPaise: data.amountPaise,
      account: data.account,
      reason: data.reason,
    },
    ip: input.ip,
  });
  await notify(
    tx,
    [member.id]
      .filter((id) => id !== actor.id)
      .map((memberId) => ({
        memberId,
        type: data.direction === "credit" ? "account_credited" : "account_debited",
        params: { amountPaise: data.amountPaise, reason: data.reason },
        link: `/members/${member.id}`,
      })),
  );
  return row!;
}

export async function listAdjustments(
  db: Db | Tx,
  input: { viewer: Viewer; memberId: string },
): Promise<(AdjustmentRow & { byName: string })[]> {
  if (input.viewer.role === "member" && input.viewer.id !== input.memberId) {
    throw new AppError("not_found", "That member does not exist.");
  }
  const rows = await db
    .select({ a: memberAdjustments, byName: members.name })
    .from(memberAdjustments)
    .innerJoin(members, eq(members.id, memberAdjustments.createdBy))
    .where(eq(memberAdjustments.memberId, input.memberId))
    .orderBy(desc(memberAdjustments.createdAt));
  return rows.map((r) => ({ ...r.a, byName: r.byName }));
}
