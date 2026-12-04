import { requireRole } from "@/lib/auth/guards";
import { STAFF_ROLES } from "@/lib/auth/roles";
import { withHandler } from "@/lib/http/handler";
import { remindOverdue } from "@/lib/services/reminders";
import { bulkRemindSchema } from "@/lib/validation/notification.schema";

/** POST /api/notifications/bulk-remind: remind some or all overdue members (CAS-22). */
export const POST = withHandler(async ({ requireSession, body, db, ip }) => {
  const session = await requireSession();
  requireRole(session, STAFF_ROLES);
  const input = await body(bulkRemindSchema);
  return db.transaction((tx) =>
    remindOverdue(tx, {
      actor: { id: session.memberId, role: session.role },
      memberIds: "memberIds" in input ? input.memberIds : undefined,
      ip,
    }),
  );
});
