import { z } from "zod";

/** One crore rupees in paise: a typo guard, not a business rule. */
const MAX_PAISE = 10_000_000_00;

const money = z
  .number({ error: "Enter the amount." })
  .int("The amount must be in whole paise.")
  .positive("The amount must be above zero.")
  .max(MAX_PAISE, "The amount is too large.");

export const LOAN_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "disbursed",
  "closed",
  "cancelled",
] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

export const loanParamsSchema = z.object({ id: z.uuid({ error: "That loan id is not valid." }) });

/** `POST /api/loans`: anyone asks for themselves. */
export const loanRequestSchema = z.strictObject({
  requestedPaise: money,
  purpose: z
    .string({ error: "Say what the loan is for." })
    .trim()
    .min(1, "Say what the loan is for.")
    .max(300, "Keep it under 300 characters."),
  installmentsRequested: z
    .number({ error: "Enter the number of installments." })
    .int("Whole installments only.")
    .min(1, "At least one installment.")
    .max(60, "At most 60 installments."),
});
export type LoanRequestInput = z.output<typeof loanRequestSchema>;

/** `GET /api/loans`. A member's `memberId` is ignored by the server. */
export const loansQuerySchema = z.object({
  status: z.enum(LOAN_STATUSES).optional(),
  memberId: z.uuid("That member id is not valid.").optional(),
});
