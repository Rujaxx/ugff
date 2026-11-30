import { z } from "zod";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password";

/** The member whose invite is being created or reissued. */
export const inviteParamsSchema = z.object({
  id: z.uuid({ error: "That member id is not valid." }),
});

/** Accept an invite: the one-time token from the link, a new password and a language. */
export const acceptInviteSchema = z.object({
  token: z
    .string({ error: "The invite link is missing its token." })
    .min(1, "The invite link is missing its token.")
    .max(200, "This invite link is not valid."),
  password: z
    .string({ error: "Choose a password." })
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
    .max(256, "That password is too long."),
  language: z.enum(["en", "hi"], { error: "Choose English or Hindi." }),
});

export type AcceptInviteInput = z.output<typeof acceptInviteSchema>;
