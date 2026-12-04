import { z } from "zod";
import { contributionRuleSchema } from "@/lib/validation/member.schema";

/** The batch size (50) is checked by the service; this cap only guards against absurd bodies. */
const MAX_BODY_ITEMS = 500;
const dryRun = z.boolean().optional();

/** `POST /api/members/bulk`. Each row is checked one by one in the service. */
export const bulkMembersSchema = z.strictObject({
  dryRun,
  /** Create the valid rows and leave the others out. Without it, one bad row creates nothing. */
  skipInvalid: z.boolean().optional(),
  /** The month the contribution amounts start (first of a month). Defaults to this month. */
  effectiveFrom: contributionRuleSchema.shape.effectiveFrom.optional(),
  items: z
    .array(z.record(z.string(), z.unknown()))
    .min(1, "Add at least one row.")
    .max(MAX_BODY_ITEMS),
});

/** `POST /api/members/bulk-contribution-rules`: one amount and month for many members. */
export const bulkContributionSchema = z.strictObject({
  dryRun,
  memberIds: z
    .array(z.uuid("That member id is not valid."))
    .min(1, "Choose at least one member.")
    .max(MAX_BODY_ITEMS),
  amountPaise: contributionRuleSchema.shape.amountPaise,
  effectiveFrom: contributionRuleSchema.shape.effectiveFrom,
});
