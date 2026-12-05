import { z } from "zod";

/** One crore rupees in paise: a typo guard, not a business rule. */
const MAX_PAISE = 10_000_000_00;

export const EXPENSE_STATUSES = ["requested", "approved", "rejected", "paid", "cancelled"] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];
/** What a screen shows: a paid expense that a correction undid reads as reversed. */
export type ExpenseViewStatus = ExpenseStatus | "reversed";

export const expenseParamsSchema = z.object({
  id: z.uuid({ error: "That expense id is not valid." }),
});

/** `POST /api/expenses`. Whether the category exists is the service's check. */
export const expenseSubmitSchema = z.strictObject({
  category: z.string({ error: "Choose a category." }).trim().min(1, "Choose a category."),
  amountPaise: z
    .number({ error: "Enter the amount." })
    .int("The amount must be in whole paise.")
    .positive("The amount must be above zero.")
    .max(MAX_PAISE, "The amount is too large."),
  purpose: z
    .string({ error: "Say what the money is for." })
    .trim()
    .min(1, "Say what the money is for.")
    .max(300, "Keep it under 300 characters."),
});
export type ExpenseSubmitInput = z.output<typeof expenseSubmitSchema>;

const note = z.string().trim().max(300, "Keep the note under 300 characters.");

export const expenseDecisionSchema = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("approve"), note: note.optional() }),
  z.strictObject({ decision: z.literal("reject"), note: note.min(1, "Write why it is rejected.") }),
]);
export type ExpenseDecisionInput = z.output<typeof expenseDecisionSchema>;

/** How the money was paid out. A UPI or bank transfer needs its reference. */
export const expensePaySchema = z
  .strictObject({
    method: z.enum(["cash", "upi", "bank"], { error: "Choose cash, UPI or bank." }),
    reference: z
      .string()
      .trim()
      .max(100, "The reference is too long.")
      .transform((v) => (v === "" ? null : v))
      .nullish(),
    paidOn: z.iso.date("Enter the date of payment, like 2026-12-03."),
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
export type ExpensePayInput = z.output<typeof expensePaySchema>;

/** `GET /api/expenses`. `period` is the month it was asked, like 2026-12. */
export const expensesQuerySchema = z.object({
  status: z.enum(EXPENSE_STATUSES).optional(),
  category: z.string().trim().min(1).optional(),
  period: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-12.")
    .optional(),
});
