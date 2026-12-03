import { z } from "zod";

/** `GET /api/notifications`. `before` is the `nextBefore` of the previous page. */
export const notificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional(),
  before: z.iso.datetime({ error: "That timestamp is not valid." }).optional(),
});

/** `POST /api/notifications/read`: some ids, or everything. */
export const markReadSchema = z.union([
  z.strictObject({ all: z.literal(true) }),
  z.strictObject({
    ids: z.array(z.uuid("That notification id is not valid.")).min(1).max(100),
  }),
]);
