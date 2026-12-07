import { z } from "zod";
import { EXPENSE_STATUSES } from "@/lib/validation/expense.schema";
import { LOAN_STATUSES } from "@/lib/validation/loan.schema";

const day = z.iso.date("Enter a date, like 2026-12-03.");

/** `GET /api/reports/statement`. With no `memberId`, the viewer's own. */
export const statementQuerySchema = z.object({
  memberId: z.uuid("That member id is not valid.").optional(),
  from: day.optional(),
  to: day.optional(),
});

/** `GET /api/reports/collection`. With no `period`, the current month. */
export const collectionQuerySchema = z.object({
  period: z
    .string({ error: "Choose a month." })
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month, like 2026-12.")
    .optional(),
});

/** `GET /api/reports/fund-position`. With no dates, the whole book. */
export const fundPositionQuerySchema = z.object({ from: day.optional(), to: day.optional() });

/** `GET /api/reports/loan-register`. With no `status`, every loan. */
export const loanRegisterQuerySchema = z.object({
  status: z.enum(LOAN_STATUSES, { error: "Choose a loan status." }).optional(),
});

/** `GET /api/reports/expense-register`: by the day it was paid (or asked, if not paid yet). */
export const expenseRegisterQuerySchema = z.object({
  from: day.optional(),
  to: day.optional(),
  category: z.string().trim().min(1).max(60).optional(),
  status: z
    .enum([...EXPENSE_STATUSES, "reversed"], { error: "Choose an expense status." })
    .optional(),
});

/** `GET /api/reports/annual`. With no `year`, the current one. */
export const annualQuerySchema = z.object({
  year: z.coerce
    .number({ error: "Choose a year, like 2026." })
    .int("Choose a year, like 2026.")
    .min(2000, "Choose a year, like 2026.")
    .max(2100, "Choose a year, like 2026.")
    .optional(),
});
