import { z } from "zod";

/** Largest amounts accepted, in paise (one crore rupees): a typo guard, not a business rule. */
const MAX_PAISE = 10_000_000_00;

const categoryName = z
  .string({ error: "Enter a category name." })
  .trim()
  .min(1, "Enter a category name.")
  .max(40, "Keep category names under 40 characters.");

/**
 * Any subset of the settings. Unknown keys are refused, so a typo never silently does nothing.
 * `null` on a loan limit or the default contribution means "no limit" / "not set".
 */
export const settingsPatchSchema = z
  .strictObject({
    groupName: z
      .string({ error: "Enter the group name." })
      .trim()
      .min(1, "Enter the group name.")
      .max(80, "Keep the group name under 80 characters."),
    dueDay: z
      .number({ error: "Enter a day from 1 to 28." })
      .int("Enter a whole day from 1 to 28.")
      .min(1, "Enter a day from 1 to 28.")
      .max(28, "Enter a day from 1 to 28."),
    defaultContributionPaise: z
      .number({ error: "Enter an amount." })
      .int()
      .min(1, "Enter an amount above zero.")
      .max(MAX_PAISE, "That amount is too large.")
      .nullable(),
    expenseCategories: z
      .array(categoryName)
      .min(1, "Keep at least one category.")
      .max(30, "Use at most 30 categories.")
      .refine(
        (list) => new Set(list.map((name) => name.toLowerCase())).size === list.length,
        "Category names must all be different.",
      ),
    membersCanSubmitExpenses: z.boolean({ error: "Choose on or off." }),
    loanMaxAmountPaise: z
      .number({ error: "Enter an amount." })
      .int()
      .min(1, "Enter an amount above zero.")
      .max(MAX_PAISE, "That amount is too large.")
      .nullable(),
    loanMaxInstallments: z
      .number({ error: "Enter a number of installments." })
      .int("Enter a whole number.")
      .min(1, "Enter at least 1.")
      .max(120, "Enter 120 or fewer.")
      .nullable(),
    requireMemberConfirmation: z.boolean({ error: "Choose on or off." }),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, "Send at least one setting to change.");

export type SettingsPatch = z.output<typeof settingsPatchSchema>;
