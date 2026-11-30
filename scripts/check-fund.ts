import { checkFund } from "@/lib/fund";
import { formatRupees } from "@/lib/money";
import { connectFromArgs, runScript } from "./target";

/** Print opening + Σin − Σout and exit non-zero if the books show drift. */
runScript(async () => {
  const { db, pool, label } = connectFromArgs();
  try {
    const r = await checkFund(db);
    console.log(`fund check (${label} database)`);
    console.log(`  opening     ${formatRupees(r.openingPaise)}`);
    console.log(`  total in    ${formatRupees(r.inPaise)}  (includes opening)`);
    console.log(`  total out   ${formatRupees(r.outPaise)}`);
    console.log(
      `  balance     ${formatRupees(r.balancePaise)}  (cash ${formatRupees(r.cashPaise)}, bank ${formatRupees(r.bankPaise)})`,
    );
    if (r.problems.length === 0) {
      console.log("OK: no drift");
      return 0;
    }
    for (const problem of r.problems) console.error(`DRIFT: ${problem}`);
    return 1;
  } finally {
    await pool.end();
  }
});
