import { z } from "zod";

/** One crore rupees in paise: a typo guard, not a business rule. */
const MAX_PAISE = 10_000_000_00;

export const PAYMENT_METHODS = ["cash", "upi", "bank"] as const;

/** `POST /api/payments`. The reference (UPI id, bank reference) is required for UPI and bank. */
export const recordPaymentSchema = z
  .strictObject({
    memberId: z.uuid("Choose a member."),
    amountPaise: z
      .number({ error: "Enter the amount." })
      .int("The amount must be in whole paise.")
      .positive("The amount must be above zero.")
      .max(MAX_PAISE, "The amount is too large."),
    method: z.enum(PAYMENT_METHODS, { error: "Choose cash, UPI or bank." }),
    reference: z
      .string()
      .trim()
      .max(100, "The reference is too long.")
      .transform((v) => (v === "" ? null : v))
      .nullish(),
    paidOn: z.iso.date("Enter the date of payment, like 2026-12-03."),
    /** Optional split. Leave out for oldest first. */
    allocations: z
      .array(
        z.strictObject({
          dueId: z.uuid("That due is not valid."),
          /** Leave out for the month's contribution; "late_fee" pays the fee that month earned. */
          kind: z.enum(["due", "late_fee"]).optional(),
          amountPaise: z.number().int("Whole paise only."),
        }),
      )
      .max(36, "Too many months in one payment.")
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (v.method !== "cash" && !v.reference) {
      ctx.addIssue({
        code: "custom",
        path: ["reference"],
        message: "Enter the UPI or bank reference.",
      });
    }
  });

export type RecordPaymentInput = z.output<typeof recordPaymentSchema>;

/** `GET /api/payments`. A member's `memberId` is ignored by the server: they only see their own. */
export const paymentsQuerySchema = z.object({
  status: z.enum(["awaiting", "verified", "rejected", "disputed"]).optional(),
  period: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month, like 2026-12.")
    .optional(),
  memberId: z.uuid("That member id is not valid.").optional(),
  method: z.enum(["cash", "upi", "bank"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  before: z.iso.datetime({ error: "That timestamp is not valid." }).optional(),
});
