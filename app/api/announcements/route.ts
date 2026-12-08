import { requireRole } from "@/lib/auth/guards";
import { withHandler } from "@/lib/http/handler";
import { listAnnouncements, postAnnouncement } from "@/lib/services/announcements";
import { announcementSchema } from "@/lib/validation/announcement.schema";

/** GET /api/announcements: everyone signed in reads what is showing. */
export const GET = withHandler(async ({ requireSession, db }) => {
  const session = await requireSession();
  return {
    announcements: await listAnnouncements(db, {
      viewer: { id: session.memberId, role: session.role },
      includeEnded: true,
    }),
  };
});

/** POST /api/announcements: Chairman and Vice Chairman post one. */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, ["chairman", "vice_chairman"]);
  const data = await body(announcementSchema);
  const announcement = await db.transaction((tx) =>
    postAnnouncement(tx, { actor: { id: session.memberId, role: session.role }, data, ip }),
  );
  return Response.json({ data: { announcement } }, { status: 201 });
});
