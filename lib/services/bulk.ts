import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { Db, Tx } from "@/lib/db/client";
import { AppError, type ErrorCode } from "@/lib/http/errors";
import { recordRepayment, rejectRepayment, verifyRepayment } from "@/lib/services/loan-repayments";
import { bulkRepaymentItemSchema } from "@/lib/validation/loan.schema";
import { audit } from "@/lib/services/audit";
import {
  confirmPayment,
  rejectPayment,
  verifyPayment,
  type Actor,
} from "@/lib/services/payment-flow";
import { recordPayment } from "@/lib/services/payments";
import { listPendingIdsOf } from "@/lib/services/payment-queries";
import { recordPaymentSchema } from "@/lib/validation/payment.schema";

/**
 * Bulk actions are a convenience over the single ones, never a shortcut around them. Each item
 * runs the same service in its OWN transaction, so one bad row (a repeated reference, too much
 * money) is reported and the others still go through. Every item writes its own audit row, and a
 * batch of new payments shares one `batch_id`.
 */

/** The most items in one call (SPEC: bulk actions). */
export const MAX_BATCH = 50;

export interface BulkResult {
  /** The position of the item in the request, from 0. */
  index: number;
  ok: boolean;
  /** The payment id, when the item worked (or would have, in a dry run). */
  id?: string;
  code?: ErrorCode;
  message?: string;
  field?: string;
}

export interface BulkOutcome {
  dryRun: boolean;
  results: BulkResult[];
  succeeded: number;
  failed: number;
}

/** Thrown inside a dry run to undo the item after it has been checked in full. */
class Undo extends Error {
  constructor(readonly value: unknown) {
    super("dry run");
  }
}

export function tooMany(count: number): void {
  if (count > MAX_BATCH) {
    throw new AppError("batch_too_large", `At most ${MAX_BATCH} items can go in one batch.`);
  }
  if (count === 0) throw new AppError("invalid_input", "Add at least one item.");
}

function failure(index: number, error: unknown): BulkResult {
  if (error instanceof AppError) {
    return { index, ok: false, code: error.code, message: error.message, field: error.field };
  }
  console.error("bulk item failed", error);
  return { index, ok: false, code: "internal_error", message: "Something went wrong." };
}

/**
 * Run `work` once per item, each in its own transaction. In a dry run the item is carried out in
 * full and then undone, so the answer is exactly what a real run would have said.
 */
export async function runEach<I>(
  db: Db,
  items: I[],
  dryRun: boolean,
  work: (tx: Tx, item: I, index: number) => Promise<string | undefined>,
  precheck: (item: I, index: number) => AppError | null = () => null,
): Promise<BulkOutcome> {
  const results: BulkResult[] = [];
  for (const [index, item] of items.entries()) {
    const refused = precheck(item, index);
    if (refused) {
      results.push(failure(index, refused));
      continue;
    }
    try {
      const id = await db.transaction(async (tx) => {
        const made = await work(tx, item, index);
        if (dryRun) throw new Undo(made);
        return made;
      });
      results.push({ index, ok: true, id });
    } catch (error) {
      if (error instanceof Undo) {
        results.push({ index, ok: true, id: error.value as string | undefined });
      } else {
        results.push(failure(index, error));
      }
    }
  }
  const succeeded = results.filter((r) => r.ok).length;
  return { dryRun, results, succeeded, failed: results.length - succeeded };
}

/** Shape-check the rows of a record batch and spot a method and reference used twice in it. */
function precheckMoneyRows<T extends { method: string; reference?: string | null }>(
  schema: z.ZodType<T>,
  items: unknown[],
) {
  const parsed = items.map((raw) => schema.safeParse(raw));
  const seen = new Set<string>();
  const early = new Map<number, AppError>();
  parsed.forEach((p, index) => {
    if (!p.success) {
      const issue = p.error.issues[0];
      early.set(
        index,
        new AppError("invalid_input", issue?.message ?? "This row is not valid.", {
          field: typeof issue?.path[0] === "string" ? issue.path[0] : undefined,
        }),
      );
      return;
    }
    const { method, reference } = p.data;
    if (!reference) return;
    const k = key(method, reference);
    if (seen.has(k)) {
      early.set(
        index,
        new AppError(
          "duplicate_payment",
          "This method and reference is used twice in this batch.",
          { field: "reference" },
        ),
      );
    }
    seen.add(k);
  });
  return { parsed, precheck: (_item: unknown, index: number) => early.get(index) ?? null };
}

/** One line in the audit log for the whole action, besides each item's own rows. */
async function auditBatch(
  db: Db,
  input: {
    actorId: string;
    action: string;
    entityType?: "payments" | "loan_repayments";
    entityId: string | null;
    outcome: BulkOutcome;
    ip?: string | null;
  },
): Promise<void> {
  if (input.outcome.dryRun) return;
  await db.transaction((tx) =>
    audit.log(tx, {
      actorId: input.actorId,
      action: input.action,
      entityType: input.entityType ?? "payments",
      entityId: input.entityId,
      after: { succeeded: input.outcome.succeeded, failed: input.outcome.failed },
      ip: input.ip,
    }),
  );
}

const key = (method: string, reference: string) =>
  `${method}\u0000${reference.trim().toLowerCase()}`;

/**
 * Record many payments at once (the collection sheet). Every row is checked like a single
 * payment, and a method plus reference used twice inside the batch is refused on its second row.
 */
export async function recordPaymentsBulk(
  db: Db,
  input: {
    actorId: string;
    items: unknown[];
    dryRun?: boolean;
    now?: Date;
    ip?: string | null;
  },
): Promise<BulkOutcome & { batchId: string | null }> {
  tooMany(input.items.length);
  const dryRun = input.dryRun ?? false;
  const batchId = randomUUID();

  const { parsed, precheck } = precheckMoneyRows(recordPaymentSchema, input.items);

  const outcome = await runEach(
    db,
    parsed,
    dryRun,
    async (tx, p) => {
      if (!p.success) throw new AppError("invalid_input", "This row is not valid.");
      const { payment } = await recordPayment(tx, {
        actorId: input.actorId,
        data: p.data,
        now: input.now,
        ip: input.ip,
        batchId,
      });
      return payment.id;
    },
    precheck,
  );
  await auditBatch(db, {
    actorId: input.actorId,
    action: "payment.bulk_record",
    entityId: batchId,
    outcome,
    ip: input.ip,
  });
  return { ...outcome, batchId: dryRun ? null : batchId };
}

/** Chairman or Vice Chairman verifies several pending payments; each is decided on its own. */
export async function verifyPaymentsBulk(
  db: Db,
  input: { actor: Actor; ids: string[]; dryRun?: boolean; now?: Date; ip?: string | null },
): Promise<BulkOutcome> {
  tooMany(input.ids.length);
  const outcome = await runEach(db, input.ids, input.dryRun ?? false, async (tx, paymentId) => {
    await verifyPayment(tx, { paymentId, actor: input.actor, now: input.now, ip: input.ip });
    return paymentId;
  });
  await auditBatch(db, {
    actorId: input.actor.id,
    action: "payment.bulk_verify",
    entityId: null,
    outcome,
    ip: input.ip,
  });
  return outcome;
}

/** Chairman or Vice Chairman rejects several pending payments with one shared reason. */
export async function rejectPaymentsBulk(
  db: Db,
  input: {
    actor: Actor;
    ids: string[];
    reason: string;
    dryRun?: boolean;
    now?: Date;
    ip?: string | null;
  },
): Promise<BulkOutcome> {
  tooMany(input.ids.length);
  const outcome = await runEach(db, input.ids, input.dryRun ?? false, async (tx, paymentId) => {
    await rejectPayment(tx, {
      paymentId,
      actor: input.actor,
      reason: input.reason,
      now: input.now,
      ip: input.ip,
    });
    return paymentId;
  });
  await auditBatch(db, {
    actorId: input.actor.id,
    action: "payment.bulk_reject",
    entityId: null,
    outcome,
    ip: input.ip,
  });
  return outcome;
}

/**
 * A member confirms their own pending payments in one go (MEM-60). With `ids` they pick; with
 * `all` every pending payment of theirs is confirmed. Someone else's id is refused for that row.
 */
export async function confirmPaymentsBulk(
  db: Db,
  input: {
    actor: Actor;
    ids?: string[];
    all?: boolean;
    dryRun?: boolean;
    now?: Date;
    ip?: string | null;
  },
): Promise<BulkOutcome> {
  const ids = input.all ? await listPendingIdsOf(db, input.actor.id) : (input.ids ?? []);
  tooMany(ids.length);
  const outcome = await runEach(db, ids, input.dryRun ?? false, async (tx, paymentId) => {
    await confirmPayment(tx, { paymentId, actor: input.actor, now: input.now, ip: input.ip });
    return paymentId;
  });
  await auditBatch(db, {
    actorId: input.actor.id,
    action: "payment.bulk_confirm",
    entityId: null,
    outcome,
    ip: input.ip,
  });
  return outcome;
}

/** A repayment round (CAS-21): each row is a normal repayment, judged on its own. */
export async function recordRepaymentsBulk(
  db: Db,
  input: { actor: Actor; items: unknown[]; dryRun?: boolean; now?: Date; ip?: string | null },
): Promise<BulkOutcome & { batchId: string | null }> {
  tooMany(input.items.length);
  const dryRun = input.dryRun ?? false;
  const batchId = randomUUID();
  const { parsed, precheck } = precheckMoneyRows(bulkRepaymentItemSchema, input.items);
  const outcome = await runEach(
    db,
    parsed,
    dryRun,
    async (tx, p) => {
      if (!p.success) throw new AppError("invalid_input", "This row is not valid.");
      const { loanId, ...data } = p.data;
      const { repayment } = await recordRepayment(tx, {
        actor: input.actor,
        loanId,
        data,
        now: input.now,
        ip: input.ip,
        batchId,
      });
      return repayment.id;
    },
    precheck,
  );
  await auditBatch(db, {
    actorId: input.actor.id,
    action: "repayment.bulk_record",
    entityType: "loan_repayments",
    entityId: batchId,
    outcome,
    ip: input.ip,
  });
  return { ...outcome, batchId: dryRun ? null : batchId };
}

export async function verifyRepaymentsBulk(
  db: Db,
  input: { actor: Actor; ids: string[]; dryRun?: boolean; now?: Date; ip?: string | null },
): Promise<BulkOutcome> {
  tooMany(input.ids.length);
  const outcome = await runEach(db, input.ids, input.dryRun ?? false, async (tx, repaymentId) => {
    await verifyRepayment(tx, { repaymentId, actor: input.actor, now: input.now, ip: input.ip });
    return repaymentId;
  });
  await auditBatch(db, {
    actorId: input.actor.id,
    action: "repayment.bulk_verify",
    entityType: "loan_repayments",
    entityId: null,
    outcome,
    ip: input.ip,
  });
  return outcome;
}

export async function rejectRepaymentsBulk(
  db: Db,
  input: {
    actor: Actor;
    ids: string[];
    reason: string;
    dryRun?: boolean;
    now?: Date;
    ip?: string | null;
  },
): Promise<BulkOutcome> {
  tooMany(input.ids.length);
  const outcome = await runEach(db, input.ids, input.dryRun ?? false, async (tx, repaymentId) => {
    await rejectRepayment(tx, {
      repaymentId,
      actor: input.actor,
      reason: input.reason,
      now: input.now,
      ip: input.ip,
    });
    return repaymentId;
  });
  await auditBatch(db, {
    actorId: input.actor.id,
    action: "repayment.bulk_reject",
    entityType: "loan_repayments",
    entityId: null,
    outcome,
    ip: input.ip,
  });
  return outcome;
}
