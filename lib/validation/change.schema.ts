import { z } from "zod";

export const changeParamsSchema = z.object({
  id: z.uuid({ error: "That change id is not valid." }),
});

export const rejectChangeSchema = z.strictObject({
  note: z.string().trim().max(300, "Keep the note under 300 characters.").optional(),
});
