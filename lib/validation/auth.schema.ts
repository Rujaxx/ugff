import { z } from "zod";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password";
import { phoneSchema } from "@/lib/validation/phone";

/** Login: phone in any supported format (normalised) plus password. */
export const loginSchema = z.object({
  phone: phoneSchema,
  // No minimum here: a wrong or short password is just "incorrect". The cap stops huge inputs
  // from being hashed.
  password: z
    .string({ error: "Enter your password." })
    .min(1, "Enter your password.")
    .max(256, "That password is too long."),
});

export type LoginInput = z.output<typeof loginSchema>;

/** Change password: the current one and a new one of at least the minimum length. */
export const changePasswordSchema = z.object({
  currentPassword: z
    .string({ error: "Enter your current password." })
    .min(1, "Enter your current password.")
    .max(256, "That password is too long."),
  newPassword: z
    .string({ error: "Choose a new password." })
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
    .max(256, "That password is too long."),
});
