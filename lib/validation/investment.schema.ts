import { z } from "zod";

const MAX_PAISE = 10_000_000_00;

export const INVESTMENT_KINDS = [
  "fixed_deposit",
  "mutual_fund",
  "gold",
  "land",
  "business",
  "other",
] as const;
export type InvestmentKind = (typeof INVESTMENT_KINDS)[number];

export const investmentParamsSchema = z.object({
  id: z.uuid({ error: "That investment id is not valid." }),
});

const paise = (message: string) =>
  z
    .number({ error: message })
    .int("The amount must be in whole paise.")
    .positive("The amount must be above zero.")
    .max(MAX_PAISE, "The amount is too large.");

const note = z.string().trim().max(300, "Keep it under 300 characters.");

/** `POST /api/investments`: invest the group's money. This pays it out of the fund. */
export const investmentCreateSchema = z.strictObject({
  kind: z.enum(INVESTMENT_KINDS, { error: "Choose the type of investment." }),
  name: z
    .string({ error: "Write what it is." })
    .trim()
    .min(1, "Write what it is.")
    .max(100, "Keep the name under 100 characters."),
  amountPaise: paise("Enter the amount."),
  account: z.enum(["cash", "bank"], { error: "Choose cash or bank." }),
  investedOn: z.iso.date("Enter the date, like 2026-12-03."),
  maturesOn: z.iso.date("Enter the maturity date, like 2027-12-03.").optional(),
});
export type InvestmentCreateInput = z.output<typeof investmentCreateSchema>;

/** `POST /api/investments/:id/value`: note what it is worth today. */
export const investmentValueSchema = z.strictObject({
  valuePaise: z
    .number({ error: "Enter the value." })
    .int("The value must be in whole paise.")
    .min(0, "The value cannot be below zero.")
    .max(MAX_PAISE, "The value is too large."),
  note: note.optional(),
});
export type InvestmentValueInput = z.output<typeof investmentValueSchema>;

/** `POST /api/investments/:id/return`: money came back from it. */
export const investmentReturnSchema = z.strictObject({
  amountPaise: paise("Enter the amount received."),
  account: z.enum(["cash", "bank"], { error: "Choose cash or bank." }),
  receivedOn: z.iso.date("Enter the date, like 2026-12-03."),
  note: note.optional(),
});
export type InvestmentReturnInput = z.output<typeof investmentReturnSchema>;

/** `POST /api/investments/:id/close`. */
export const investmentCloseSchema = z.strictObject({ note: note.optional() });
export type InvestmentCloseInput = z.output<typeof investmentCloseSchema>;
