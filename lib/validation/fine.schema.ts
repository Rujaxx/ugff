import { z } from "zod";

const MAX_PAISE = 10_000_000_00;

export const fineParamsSchema = z.object({ id: z.uuid({ error: "That fine id is not valid." }) });

const reason = z
  .string({ error: "Write the reason." })
  .trim()
  .min(1, "Write the reason.")
  .max(300, "Keep it under 300 characters.");

/** `POST /api/fines`. */
export const fineCreateSchema = z.strictObject({
  memberId: z.uuid({ error: "Choose the member." }),
  reason,
  amountPaise: z
    .number({ error: "Enter the amount." })
    .int("The amount must be in whole paise.")
    .positive("The amount must be above zero.")
    .max(MAX_PAISE, "The amount is too large."),
  dueOn: z.iso.date("Enter the date to pay by, like 2026-12-20."),
});
export type FineCreateInput = z.output<typeof fineCreateSchema>;

/** `POST /api/fines/:id/payments`: the whole fine, paid once. */
export const finePaySchema = z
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
export type FinePayInput = z.output<typeof finePaySchema>;

/** `POST /api/fines/:id/waive`. */
export const fineWaiveSchema = z.strictObject({ reason });
export type FineWaiveInput = z.output<typeof fineWaiveSchema>;
