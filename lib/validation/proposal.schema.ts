import { z } from "zod";

export const proposalParamsSchema = z.object({
  id: z.uuid({ error: "That proposal id is not valid." }),
});

export const VOTE_CHOICES = ["yes", "no", "abstain"] as const;
export type VoteChoice = (typeof VOTE_CHOICES)[number];

/** `POST /api/proposals`: the voting window ends at the close of `closesOn` (IST). */
export const proposalCreateSchema = z.strictObject({
  title: z
    .string({ error: "Write the title." })
    .trim()
    .min(1, "Write the title.")
    .max(120, "Keep the title under 120 characters."),
  description: z
    .string({ error: "Write what is being decided." })
    .trim()
    .min(1, "Write what is being decided.")
    .max(2000, "Keep it under 2,000 characters."),
  closesOn: z.iso.date("Enter the last day to vote, like 2026-12-20."),
  quorumPercent: z
    .number()
    .int("Use a whole number.")
    .min(1, "Quorum is at least 1%.")
    .max(100, "Quorum is at most 100%.")
    .default(50),
  approvalPercent: z
    .number()
    .int("Use a whole number.")
    .min(1, "Approval is at least 1%.")
    .max(99, "Approval is at most 99%.")
    .default(50),
});
export type ProposalCreateInput = z.output<typeof proposalCreateSchema>;

/** `POST /api/proposals/:id/vote`. */
export const voteSchema = z.strictObject({
  choice: z.enum(VOTE_CHOICES, { error: "Choose yes, no or abstain." }),
});
export type VoteInput = z.output<typeof voteSchema>;
