import { z } from "zod";
import { phoneSchema } from "@/lib/validation/phone";

/** One crore rupees in paise: a typo guard, not a business rule. */
const MAX_PAISE = 10_000_000_00;

const name = z
  .string({ error: "Enter the member's name." })
  .trim()
  .min(1, "Enter the member's name.")
  .max(80, "Keep the name under 80 characters.");

const email = z
  .string({ error: "Enter a valid email address." })
  .trim()
  .max(200, "That email address is too long.")
  .pipe(z.email("Enter a valid email address."));

/** Roles a Chairman can hand out. There is only ever one Chairman, set up with the group. */
export const assignableRoleSchema = z.enum(["vice_chairman", "cashier", "member"], {
  error: "Choose Vice Chairman, Cashier or Member.",
});

/** The first day of a month, YYYY-MM-01. */
const firstOfMonth = z
  .string({ error: "Choose the month the amount starts." })
  .regex(/^\d{4}-(0[1-9]|1[0-2])-01$/, "Choose the first day of a month.");

/** Add a member. The contribution is optional here; it can be set later. */
export const createMemberSchema = z.strictObject({
  name,
  phone: phoneSchema,
  email: email.nullish().transform((value) => value ?? null),
  role: assignableRoleSchema.default("member"),
  contributionPaise: z
    .number({ error: "Enter an amount." })
    .int("Enter the amount in whole paise.")
    .min(1, "Enter an amount above zero.")
    .max(MAX_PAISE, "That amount is too large.")
    .optional(),
  /** Defaults to the current month when an amount is given. */
  effectiveFrom: firstOfMonth.optional(),
});

/** Change any of a member's name, phone, email or role. Status has its own routes. */
export const updateMemberSchema = z
  .strictObject({
    name: name.optional(),
    phone: phoneSchema.optional(),
    email: email.nullable().optional(),
    role: assignableRoleSchema.optional(),
    /** Everything the member holds, for example Vice Chairman and Cashier together. */
    roles: z.array(assignableRoleSchema).min(1).max(3).optional(),
  })
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: "Send at least one thing to change.",
  });

export const deactivateSchema = z.strictObject({ confirm: z.boolean().optional() });

export type CreateMemberInput = z.output<typeof createMemberSchema>;
export type UpdateMemberInput = z.output<typeof updateMemberSchema>;

/** What a member owes from a month on. */
export const contributionRuleSchema = z.strictObject({
  amountPaise: z
    .number({ error: "Enter an amount." })
    .int("Enter the amount in whole paise.")
    .min(1, "Enter an amount above zero.")
    .max(MAX_PAISE, "That amount is too large."),
  effectiveFrom: firstOfMonth,
});
