import { z } from "zod";

const day = z.iso.date("Enter a date, like 2026-12-03.");

/** `GET /api/reports/statement`. With no `memberId`, the viewer's own. */
export const statementQuerySchema = z.object({
  memberId: z.uuid("That member id is not valid.").optional(),
  from: day.optional(),
  to: day.optional(),
});

/** `GET /api/reports/collection`. With no `period`, the current month. */
export const collectionQuerySchema = z.object({
  period: z
    .string({ error: "Choose a month." })
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month, like 2026-12.")
    .optional(),
});

/** `GET /api/reports/fund-position`. With no dates, the whole book. */
export const fundPositionQuerySchema = z.object({ from: day.optional(), to: day.optional() });
