import { getConfig } from "@/lib/config";
import { AppError } from "@/lib/http/errors";
import { setupChairman } from "@/lib/services/setup-chairman";
import { connectFromArgs, runScript } from "./target";

/**
 * Create the first Chairman from CHAIRMAN_PHONE and CHAIRMAN_PASSWORD (and the seed contribution rules).
 * Refuses if a Chairman exists. `--reset-password` changes the existing Chairman's password instead
 * (CHAIRMAN_PHONE must match). `--test` targets TEST_DATABASE_URL.
 */
runScript(async () => {
  const { CHAIRMAN_PHONE, CHAIRMAN_PASSWORD } = getConfig();
  if (!CHAIRMAN_PHONE || !CHAIRMAN_PASSWORD) {
    console.error("Set CHAIRMAN_PHONE and CHAIRMAN_PASSWORD in .env (or the environment) first.");
    return 1;
  }
  const { db, pool, label } = connectFromArgs();
  try {
    const result = await db.transaction((tx) =>
      setupChairman(tx, {
        phone: CHAIRMAN_PHONE,
        password: CHAIRMAN_PASSWORD,
        resetPassword: process.argv.includes("--reset-password"),
      }),
    );
    console.log(
      result.action === "created"
        ? `Chairman created (${label} database). You can sign in with CHAIRMAN_PHONE and CHAIRMAN_PASSWORD.`
        : `Chairman password reset (${label} database). All their sessions were ended.`,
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
