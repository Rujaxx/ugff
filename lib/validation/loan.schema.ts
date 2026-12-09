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

const note = z.string().trim().max(300, "Keep the note under 300 characters.");

/** `POST /api/loans/:id/decision`. The schedule is made at payout, from the count and the first date. */
export const loanDecisionSchema = z.discriminatedUnion("decision", [
  z.strictObject({
    decision: z.literal("approve"),
    approvedPaise: money,
    note: note.optional(),
    installments: z
      .number({ error: "Enter the number of installments." })
      .int("Whole installments only.")
      .min(1, "At least one installment.")
      .max(60, "At most 60 installments."),
    /** Optional: when the first installment falls. Otherwise a month after the payout. */
    firstDueOn: z.iso.date("Enter a date, like 2026-12-03.").optional(),
  }),
  z.strictObject({
    decision: z.literal("reject"),
    note: note.min(1, "Write why it is rejected."),
  }),
]);
export type LoanDecisionInput = z.output<typeof loanDecisionSchema>;

/** How money changed hands, for a disbursement. A UPI or bank transfer needs its reference. */
export const disburseSchema = z
  .strictObject({
    method: z.enum(["cash", "upi", "bank"], { error: "Choose cash, UPI or bank." }),
    reference: z
      .string()
      .trim()
      .max(100, "The reference is too long.")
      .transform((v) => (v === "" ? null : v))
      .nullish(),
    disbursedOn: z.iso.date("Enter the date, like 2026-12-03."),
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
export type DisburseInput = z.output<typeof disburseSchema>;

export const repaymentParamsSchema = z.object({
  id: z.uuid({ error: "That repayment id is not valid." }),
});

const repaymentShape = {
  amountPaise: money,
  method: z.enum(["cash", "upi", "bank"], { error: "Choose cash, UPI or bank." }),
  reference: z
    .string()
    .trim()
    .max(100, "The reference is too long.")
    .transform((v) => (v === "" ? null : v))
    .nullish(),
  paidOn: z.iso.date("Enter the date of payment, like 2026-12-03."),
};
const needsReference = (v: { method: string; reference?: string | null }, ctx: z.RefinementCtx) => {
  if (v.method !== "cash" && !v.reference) {
    ctx.addIssue({
      code: "custom",
      path: ["reference"],
      message: "Enter the UPI or bank reference.",
    });
  }
};

/** `POST /api/loans/:id/repayments`. */
export const repaymentSchema = z.strictObject(repaymentShape).superRefine(needsReference);
export type RepaymentInput = z.output<typeof repaymentSchema>;

/** One row of `POST /api/loan-repayments/bulk`. */
export const bulkRepaymentItemSchema = z
  .strictObject({ loanId: z.uuid("Choose a loan."), ...repaymentShape })
  .superRefine(needsReference);

export { disputeSchema, rejectSchema } from "@/lib/validation/payment-flow.schema";

/** `GET /api/loans`. A member's `memberId` is ignored by the server. */
export const loansQuerySchema = z.object({
  status: z.enum(LOAN_STATUSES).optional(),
  memberId: z.uuid("That member id is not valid.").optional(),
});

/** `…/installments/:seq/…`: the loan and the installment's number. */
export const installmentParamsSchema = z.object({
  id: z.uuid({ error: "That loan id is not valid." }),
  seq: z.coerce.number().int().min(1, "That installment does not exist.").max(200),
});

const scheduleReason = z
  .string({ error: "Write why." })
  .trim()
  .min(1, "Write why.")
  .max(300, "Keep it under 300 characters.");

/** `POST /api/loans/:id/installments/:seq/reschedule`: move an unpaid installment to a later date. */
export const rescheduleSchema = z.strictObject({
  toDate: z.iso.date("Enter the new date, like 2026-12-03."),
  reason: scheduleReason,
  /** Also move the installments after it, a month apart from the new date. Default yes. */
  shiftFollowing: z.boolean().optional(),
});
export type RescheduleInput = z.output<typeof rescheduleSchema>;

/** `POST /api/loans/:id/installments/:seq/skip`: move an unpaid installment to the end. */
export const skipSchema = z.strictObject({ reason: scheduleReason });
export type SkipInput = z.output<typeof skipSchema>;

/** `POST /api/loans/:id/payoff`: pay the whole of what is owed. `amountPaise` is the quote shown. */
export const payoffSchema = z.strictObject(repaymentShape).superRefine(needsReference);
export type PayoffInput = z.output<typeof payoffSchema>;

const approvalReason = z
  .string({ error: "Write why." })
  .trim()
  .min(1, "Write why.")
  .max(300, "Keep it under 300 characters.");

/** `POST /api/loans/:id/withdraw`: take back an approval before the payout. */
export const withdrawSchema = z.strictObject({ reason: approvalReason });
export type WithdrawInput = z.output<typeof withdrawSchema>;

/** `POST /api/loans/:id/edit-approval`: change an approved loan before the payout. */
export const editApprovalSchema = z.strictObject({
  approvedPaise: money,
  installments: z
    .number({ error: "Enter the number of installments." })
    .int("Whole installments only.")
    .min(1, "At least one installment.")
    .max(60, "At most 60 installments."),
  /** Leave out for "a month after the payout". */
  firstDueOn: z.iso.date("Enter a date, like 2026-12-03.").nullish(),
  reason: approvalReason,
});
export type EditApprovalInput = z.output<typeof editApprovalSchema>;

/** `POST /api/loans/:id/restructure`: re-split what is still owed into new installments. */
export const restructureSchema = z.strictObject({
  installments: z
    .number({ error: "Enter the number of installments." })
    .int("Whole installments only.")
    .min(1, "At least one installment.")
    .max(60, "At most 60 installments."),
  firstDueOn: z.iso.date("Enter the date of the first new installment, like 2026-12-03."),
  reason: approvalReason,
});
export type RestructureInput = z.output<typeof restructureSchema>;
