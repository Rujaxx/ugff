import { z } from "zod";

/** One crore rupees in paise: a typo guard, not a business rule. */
const MAX_PAISE = 10_000_000_00;

const amount = (label: string) =>
  z
    .number({ error: `Enter the ${label} amount.` })
    .int(`The ${label} amount must be in whole paise.`)
    .min(0, `The ${label} amount cannot be negative.`)
    .max(MAX_PAISE, `The ${label} amount is too large.`);

/** What the group holds on day one, in each account. Zero means none; both zero is refused. */
export const openingBalanceSchema = z
  .strictObject({ cashPaise: amount("cash"), bankPaise: amount("bank") })
  .refine((v) => v.cashPaise + v.bankPaise > 0, "Enter an amount for cash, bank, or both.");

export type OpeningBalanceInput = z.output<typeof openingBalanceSchema>;

const day = z.iso.date("Enter a date, like 2026-12-03.");

/** `GET /api/cashbook`. */
export const cashbookQuerySchema = z.object({
  account: z.enum(["cash", "bank"], { error: "Choose cash or bank." }).default("cash"),
  from: day.optional(),
  to: day.optional(),
});

const positive = (label: string) =>
  z
    .number({ error: `Enter the ${label} amount.` })
    .int(`The ${label} amount must be in whole paise.`)
    .min(1, `The ${label} amount must be above zero.`)
    .max(MAX_PAISE, `The ${label} amount is too large.`);

/** `POST /api/cashbook/income`: money in that is not a contribution or a repayment. */
export const incomeSchema = z.strictObject({
  kind: z.enum(["interest", "donation", "other"], { error: "Choose interest, donation or other." }),
  source: z
    .string({ error: "Say where the money came from." })
    .trim()
    .min(1, "Say where the money came from.")
    .max(60, "Keep it to 60 characters."),
  account: z.enum(["cash", "bank"], { error: "Choose cash or bank." }),
  amountPaise: positive("income"),
  date: day.optional(),
});

export type IncomeInput = z.output<typeof incomeSchema>;

/** `POST /api/cashbook/transfers`: move money between the two accounts. */
export const transferSchema = z
  .strictObject({
    from: z.enum(["cash", "bank"], { error: "Choose where the money comes from." }),
    to: z.enum(["cash", "bank"], { error: "Choose where the money goes." }),
    amountPaise: positive("transfer"),
    date: day.optional(),
  })
  .refine((v) => v.from !== v.to, { message: "Choose two different accounts.", path: ["to"] });

export type TransferInput = z.output<typeof transferSchema>;
