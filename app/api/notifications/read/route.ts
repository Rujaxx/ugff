import { withHandler } from "@/lib/http/handler";
import { markRead } from "@/lib/services/notifications";
import { markReadSchema } from "@/lib/validation/notification.schema";

/** POST /api/notifications/read: mark some of my notifications read, or all of them. */
export const POST = withHandler(async ({ requireSession, body, db }) => {
  const session = await requireSession();
  const input = await body(markReadSchema);
  return { marked: await markRead(db, session.memberId, input) };
});
