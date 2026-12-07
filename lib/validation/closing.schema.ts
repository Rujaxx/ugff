import { z } from "zod";

/** One crore rupees in paise: a typo guard, not a business rule. */
const MAX_PAISE = 10_000_000_00;

const counted = (label: string) =>
  z
    .number({ error: `Enter the ${label}.` })
    .int(`The ${label} must be in whole paise.`)
    .min(0, `The ${label} cannot be negative.`)
    .max(MAX_PAISE, `The ${label} is too large.`);

/** A month as `YYYY-MM`. */
export const periodSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month like 2026-11.");

/** `POST /api/closing/:period`: what was counted. */
export const prepareClosingSchema = z.strictObject({
  countedCashPaise: counted("cash counted"),
  countedBankPaise: counted("bank balance"),
  note: z.string().trim().max(500, "Keep the note to 500 characters.").optional(),
});

export type PrepareClosingInput = z.output<typeof prepareClosingSchema>;

/** `POST /api/cashbook/adjustments`. */
export const adjustmentSchema = z.strictObject({
  account: z.enum(["cash", "bank"], { error: "Choose cash or bank." }),
  direction: z.enum(["in", "out"], { error: "Choose in or out." }),
  amountPaise: z
    .number({ error: "Enter the amount." })
    .int("The amount must be in whole paise.")
    .min(1, "The amount must be above zero.")
    .max(MAX_PAISE, "The amount is too large."),
  reason: z
    .string({ error: "Give a reason." })
    .trim()
    .min(1, "Give a reason.")
    .max(200, "Keep the reason to 200 characters."),
});

export type AdjustmentInput = z.output<typeof adjustmentSchema>;
