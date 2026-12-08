import { z } from "zod";
import { PAYMENT_METHODS } from "@/lib/validation/payment.schema";

const MAX_PAISE = 10_000_000_00;

const reason = z
  .string({ error: "Write why." })
  .trim()
  .min(1, "Write why.")
  .max(300, "Keep it under 300 characters.");

/** `POST /api/payments/:id/amend`: change what was recorded. At least one field must change. */
export const amendPaymentSchema = z
  .strictObject({
    amountPaise: z
      .number({ error: "Enter the amount." })
      .int("The amount must be in whole paise.")
      .positive("The amount must be above zero.")
      .max(MAX_PAISE, "The amount is too large.")
      .optional(),
    method: z.enum(PAYMENT_METHODS, { error: "Choose cash, UPI or bank." }).optional(),
    reference: z
      .string()
      .trim()
      .max(100, "The reference is too long.")
      .transform((v) => (v === "" ? null : v))
      .nullish(),
    paidOn: z.iso.date("Enter the date of payment, like 2026-12-03.").optional(),
    reason,
  })
  .superRefine((v, ctx) => {
    if (
      v.amountPaise === undefined &&
      v.method === undefined &&
      v.reference === undefined &&
      v.paidOn === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["amountPaise"],
        message: "Change at least one thing.",
      });
    }
  });
export type AmendPaymentInput = z.output<typeof amendPaymentSchema>;

/** `POST /api/payments/:id/delete`. */
export const deletePaymentSchema = z.strictObject({ reason });
export type DeletePaymentInput = z.output<typeof deletePaymentSchema>;

/** `POST /api/members/:id/adjustments`: add to or deduct from a member's account. */
export const adjustAccountSchema = z.strictObject({
  direction: z.enum(["credit", "debit"], { error: "Choose add or deduct." }),
  amountPaise: z
    .number({ error: "Enter the amount." })
    .int("The amount must be in whole paise.")
    .positive("The amount must be above zero.")
    .max(MAX_PAISE, "The amount is too large."),
  account: z.enum(["cash", "bank"], { error: "Choose cash or bank." }),
  reason,
});
export type AdjustAccountInput = z.output<typeof adjustAccountSchema>;
