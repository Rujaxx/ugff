import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { endAnnouncement } from "@/lib/services/announcements";
import { announcementParamsSchema } from "@/lib/validation/announcement.schema";

/** POST /api/announcements/:id/end: the poster (or the Chairman) ends it early. */
export const POST = withHandler<{ id: string }>(async ({ requireSession, params, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const { id } = announcementParamsSchema.parse(params);
  await db.transaction((tx) =>
    endAnnouncement(tx, { actor: { id: session.memberId, role: session.role }, id, ip }),
  );
  return { ended: true };
});
