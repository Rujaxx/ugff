import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { getSettings, updateSettings } from "@/lib/services/settings";
import { settingsPatchSchema } from "@/lib/validation/settings.schema";

/** GET /api/settings: Chairman only. Every setting, with defaults filled in. */
export const GET = withHandler(async ({ requireSession, db }) => {
  requireRole(await requireSession(), ["chairman", "vice_chairman"]);
  return { settings: await getSettings(db) };
});

/** PATCH /api/settings: Chairman only. Send only what changes; each change is audited. */
export const PATCH = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const changes = await body(settingsPatchSchema);
  const result = await db.transaction((tx) =>
    updateSettings(tx, { actorId: session.memberId, changes, ip }),
  );
  return { settings: result.settings, changed: result.changed };
});
