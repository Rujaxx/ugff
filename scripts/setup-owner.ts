import { getConfig } from "@/lib/config";
import { AppError } from "@/lib/http/errors";
import { setupOwner } from "@/lib/services/setup-owner";
import { connectFromArgs, runScript } from "./target";

/**
 * Create the first Owner from OWNER_PHONE and OWNER_PASSWORD (and the seed contribution rules).
 * Refuses if an Owner exists. `--reset-password` changes the existing Owner's password instead
 * (OWNER_PHONE must match). `--test` targets TEST_DATABASE_URL.
 */
runScript(async () => {
  const { OWNER_PHONE, OWNER_PASSWORD } = getConfig();
  if (!OWNER_PHONE || !OWNER_PASSWORD) {
    console.error("Set OWNER_PHONE and OWNER_PASSWORD in .env (or the environment) first.");
    return 1;
  }
  const { db, pool, label } = connectFromArgs();
  try {
    const result = await db.transaction((tx) =>
      setupOwner(tx, {
        phone: OWNER_PHONE,
        password: OWNER_PASSWORD,
        resetPassword: process.argv.includes("--reset-password"),
      }),
    );
    console.log(
      result.action === "created"
        ? `Owner created (${label} database). You can sign in with OWNER_PHONE and OWNER_PASSWORD.`
        : `Owner password reset (${label} database). All their sessions were ended.`,
    );
    return 0;
  } catch (error) {
    if (error instanceof AppError) {
      console.error(error.message);
      return 1;
    }
    throw error;
  } finally {
    await pool.end();
  }
});
