import { eq } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { settings } from "@/lib/db/schema";
import { audit } from "@/lib/services/audit";

/** When the last export was taken. Kept in `settings`, but written by the export script only. */
const KEY = "last_export_at";

/** The Chairman is reminded this many days after the last export. */
export const BACKUP_REMINDER_DAYS = 30;

export async function recordExport(tx: Tx, now: Date): Promise<void> {
  const value = now.toISOString();
  await tx
    .insert(settings)
    .values({ key: KEY, value, updatedAt: now })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now } });
  await audit.log(tx, {
    actorId: null,
    action: "export.taken",
    entityType: "settings",
    entityId: KEY,
    after: { at: value },
  });
}

export async function lastExportAt(db: Db | Tx): Promise<Date | null> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, KEY));
  return typeof row?.value === "string" ? new Date(row.value) : null;
}
