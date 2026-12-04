import { z } from "zod";

/** `GET /api/notifications`. `before` is the `nextBefore` of the previous page. */
export const notificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  before: z.iso.datetime({ error: "That timestamp is not valid." }).optional(),
});

/** `POST /api/notifications/bulk-remind`: some overdue members, or all of them. */
export const bulkRemindSchema = z.union([
  z.strictObject({ all: z.literal(true) }),
  z.strictObject({
    memberIds: z.array(z.uuid("That member id is not valid.")).min(1, "Choose a member.").max(50),
  }),
]);

/** `POST /api/notifications/read`: some ids, or everything. */
export const markReadSchema = z.union([
  z.strictObject({ all: z.literal(true) }),
  z.strictObject({
    ids: z.array(z.uuid("That notification id is not valid.")).min(1).max(100),
  }),
]);
