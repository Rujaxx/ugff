import { z } from "zod";
import { rejectSchema } from "@/lib/validation/payment-flow.schema";

/**
 * Bulk bodies. The batch size (50) is checked by the service, so too many is 422 and not 400.
 * Each row of a record batch is validated one by one in the service, so one bad row never
 * rejects the others; the generous cap here only guards against absurd bodies.
 */
const MAX_BODY_ITEMS = 500;
const dryRun = z.boolean().optional();

export const bulkRecordSchema = z.strictObject({
  dryRun,
  items: z.array(z.unknown()).min(1, "Add at least one row.").max(MAX_BODY_ITEMS),
});

const ids = z
  .array(z.uuid("That payment id is not valid."))
  .min(1, "Choose at least one payment.")
  .max(MAX_BODY_ITEMS);

export const bulkVerifySchema = z.strictObject({ dryRun, ids });

export const bulkRejectSchema = z.strictObject({ dryRun, ids, reason: rejectSchema.shape.reason });

export const bulkConfirmSchema = z.union([
  z.strictObject({ dryRun, all: z.literal(true) }),
  z.strictObject({ dryRun, ids }),
]);
