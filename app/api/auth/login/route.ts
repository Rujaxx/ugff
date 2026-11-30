import { sessionCookie } from "@/lib/auth/session";
import { AppError } from "@/lib/http/errors";
import { withHandler } from "@/lib/http/handler";
import { login } from "@/lib/services/auth";
import { loginSchema } from "@/lib/validation/auth.schema";

/** POST /api/auth/login: phone + password. Public. */
export const POST = withHandler(async ({ req, body, db, ip }) => {
  const input = await body(loginSchema);
  const result = await db.transaction((tx) =>
    login(tx, { ...input, ip, userAgent: req.headers.get("user-agent") }),
  );

  if (!result.ok) {
    if (result.reason === "locked") {
      const seconds = Math.max(1, Math.ceil((result.lockedUntil.getTime() - Date.now()) / 1000));
      throw new AppError(
        "account_locked",
        `Too many wrong passwords. Try again in ${Math.ceil(seconds / 60)} minutes.`,
        { retryAfterSeconds: seconds },
      );
    }
    // One message for an unknown phone and a wrong password.
    throw new AppError("unauthenticated", "Phone number or password is incorrect.", {
      field: "password",
    });
  }

  return Response.json(
    { data: { member: result.member } },
    { headers: { "set-cookie": sessionCookie(result.token, result.expiresAt) } },
  );
});
