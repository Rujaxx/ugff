import { withHandler } from "@/lib/http/handler";
import { listNotifications } from "@/lib/services/notifications";
import { notificationsQuerySchema } from "@/lib/validation/notification.schema";

/** GET /api/notifications: my own notifications, newest first, with the unread count. */
export const GET = withHandler(async ({ requireSession, query, db }) => {
  const session = await requireSession();
  const { limit, before } = query(notificationsQuerySchema);
  return listNotifications(db, session.memberId, {
    limit,
    before: before ? new Date(before) : undefined,
  });
});
