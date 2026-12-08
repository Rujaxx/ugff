import { z } from "zod";

/** What can be asked to be reversed. */
export const CORRECTION_TARGETS = [
  "payment",
  "loan_repayment",
  "expense",
  "cash_entry",
  "fine_payment",
] as const;
export type CorrectionTarget = (typeof CORRECTION_TARGETS)[number];

export const CORRECTION_STATUSES = ["requested", "approved", "rejected"] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export const correctionParamsSchema = z.object({
  id: z.uuid({ error: "That correction id is not valid." }),
});

const reason = z
  .string({ error: "Write why it is wrong." })
  .trim()
  .min(1, "Write why it is wrong.")
  .max(300, "Keep it under 300 characters.");

/** `POST /api/corrections`. */
export const correctionRequestSchema = z.strictObject({
  targetType: z.enum(CORRECTION_TARGETS, { error: "Choose what to correct." }),
  targetId: z.uuid({ error: "That record id is not valid." }),
  reason,
});
export type CorrectionRequestInput = z.output<typeof correctionRequestSchema>;

/** `POST /api/corrections/:id/approve` takes nothing but an optional note. */
export const correctionApproveSchema = z.strictObject({
  note: z.string().trim().max(300, "Keep the note under 300 characters.").optional(),
});

/** `POST /api/corrections/:id/reject` needs the reason. */
export const correctionRejectSchema = z.strictObject({ reason });

export type CorrectionDecisionInput =
  { decision: "approve"; note?: string } | { decision: "reject"; note: string };

/** `GET /api/corrections`. */
export const correctionsQuerySchema = z.object({
  status: z.enum(CORRECTION_STATUSES).optional(),
});
