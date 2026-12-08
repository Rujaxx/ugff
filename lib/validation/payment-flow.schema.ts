import { z } from "zod";

export const paymentParamsSchema = z.object({
  id: z.uuid({ error: "That payment id is not valid." }),
});

const text = (label: string) =>
  z
    .string({ error: `Write the ${label}.` })
    .trim()
    .min(1, `Write the ${label}.`)
    .max(300, `The ${label} is too long (300 characters at most).`);

/** A member disputes a payment: what is wrong with it. */
export const disputeSchema = z.strictObject({ note: text("reason for the dispute") });

/** Chairman or Vice Chairman rejects a pending payment: why. */
export const rejectSchema = z.strictObject({ reason: text("reason") });
