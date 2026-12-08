import { mkdirSync, writeFileSync } from "node:fs";
import { exportAllTables } from "@/lib/db/export";
import { istParts } from "@/lib/dates";
import { recordExport } from "@/lib/services/backup";
import { connectFromArgs, runScript } from "./target";

/** Write every table to backups/ugff-export-YYYY-MM-DD.json (git-ignored). */
runScript(async () => {
  const { db, pool, label } = connectFromArgs();
  try {
    const now = new Date();
    const data = await exportAllTables(db, now);
    const { year, month, day } = istParts(now);
    const stamp = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    mkdirSync("backups", { recursive: true });
    const file = `backups/ugff-export-${stamp}.json`;
    writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
    // So the Chairman's home can show when the last backup was taken.
    await db.transaction((tx) => recordExport(tx, now));
    const rows = Object.values(data.counts).reduce((a, b) => a + b, 0);
    console.log(
      `export (${label} database): ${Object.keys(data.tables).length} tables, ${rows} rows -> ${file}`,
    );
    console.log(
      "This file holds password hashes and session token hashes. Keep it private; never commit it.",
    );
  } finally {
    await pool.end();
  }
});
