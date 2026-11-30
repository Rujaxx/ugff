import { seedContributionRules } from "@/lib/db/seed";
import { connectFromArgs, runScript } from "./target";

/** Insert the contribution-rule structure (Rs 500, then Rs 1,000 from Oct 2024). Idempotent. */
runScript(async () => {
  const { db, pool, label } = connectFromArgs();
  try {
    const added = await seedContributionRules(db);
    console.log(`seed (${label} database): ${added} contribution rule(s) added`);
  } finally {
    await pool.end();
  }
});
