import { AppError } from "@/lib/http/errors";
import { withHandler } from "@/lib/http/handler";
import { changePassword } from "@/lib/services/members";
import { changePasswordSchema } from "@/lib/validation/auth.schema";

/** POST /api/me/password: any signed-in member changes their own password; other sessions end. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  const input = await body(changePasswordSchema);
  const result = await db.transaction((tx) => changePassword(tx, { session, ...input, ip }));

  if (!result.ok) {
    if (result.reason === "locked") {
      const seconds = Math.max(1, Math.ceil((result.lockedUntil.getTime() - Date.now()) / 1000));
      throw new AppError(
        "account_locked",
        `Too many wrong passwords. Try again in ${Math.ceil(seconds / 60)} minutes.`,
        { retryAfterSeconds: seconds },
      );
    }
    throw new AppError("invalid_input", "Your current password is incorrect.", {
      field: "currentPassword",
    });
  }
  return { endedSessions: result.endedSessions };
});
