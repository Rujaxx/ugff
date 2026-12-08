import { z } from "zod";

/** `POST /api/announcements`. */
export const announcementSchema = z.strictObject({
  title: z
    .string({ error: "Give it a title." })
    .trim()
    .min(1, "Give it a title.")
    .max(100, "Keep the title to 100 characters."),
  body: z
    .string({ error: "Write the announcement." })
    .trim()
    .min(1, "Write the announcement.")
    .max(1000, "Keep it to 1,000 characters."),
  pinned: z.boolean().default(false),
  endsOn: z.iso.date("Enter a date, like 2026-12-31.").optional(),
});

export type AnnouncementInput = z.output<typeof announcementSchema>;

export const announcementParamsSchema = z.object({
  id: z.uuid({ error: "That announcement id is not valid." }),
});
