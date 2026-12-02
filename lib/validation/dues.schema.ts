import { z } from "zod";

const period = z
  .string({ error: "Choose a month." })
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month, like 2026-12.");

/** `GET /api/dues`. A member's `memberId` is ignored by the server: they only ever see their own. */
export const duesQuerySchema = z.object({
  period: period.optional(),
  memberId: z.uuid("That member id is not valid.").optional(),
});

/** `GET /api/dues/summary`. */
export const duesSummaryQuerySchema = z.object({ period: period.optional() });

export type DuesQuery = z.infer<typeof duesQuerySchema>;
