import { z } from "zod";
import { LOCALES } from "@/lib/i18n";
import { phoneSchema } from "@/lib/validation/phone";

/** Text the member may clear: blank becomes null. */
const optionalText = (max: number, tooLong: string) =>
  z
    .string({ error: tooLong })
    .trim()
    .max(max, tooLong)
    .nullable()
    .transform((value) => (value === null || value === "" ? null : value));

/**
 * What a member may change about themselves. The phone, role and status are not here on
 * purpose: `strictObject` turns any attempt to send them into a 400.
 */
export const updateProfileSchema = z.strictObject({
  address: optionalText(300, "Keep the address under 300 characters.").optional(),
  emergencyContactName: optionalText(80, "Keep the name under 80 characters.").optional(),
  emergencyContactPhone: z
    .union([z.literal(""), z.null(), phoneSchema])
    .transform((value) => (value === "" || value === null ? null : value))
    .optional(),
  email: z
    .union([
      z.literal(""),
      z.null(),
      z
        .string()
        .trim()
        .max(200, "That email address is too long.")
        .pipe(z.email("Enter a valid email address.")),
    ])
    .transform((value) => (value === "" || value === null ? null : value))
    .optional(),
  language: z.enum(LOCALES, { error: "Choose English or Hindi." }).optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
