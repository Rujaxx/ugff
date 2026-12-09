import { istDate } from "@/lib/services/dues";
import { formatRupees } from "@/lib/money";

export const KNOWN_TYPES = [
  "loan_requested",
  "loan_approved",
  "loan_rejected",
  "loan_to_disburse",
  "loan_withdrawn",
  "loan_restructured",
  "loan_settled",
  "loan_approval_changed",
  "loan_disbursed",
  "loan_closed",
  "expense_requested",
  "expense_approved",
  "expense_rejected",
  "expense_to_pay",
  "expense_paid",
  "correction_requested",
  "correction_approved",
  "correction_rejected",
  "repayment_recorded",
  "repayment_confirmed",
  "repayment_verified",
  "repayment_rejected",
  "repayment_disputed",
  "repayment_dispute_cleared",
  "installment_soon",
  "installment_overdue",
  "installment_rescheduled",
  "installment_skipped",
  "payment_recorded",
  "payment_confirmed",
  "payment_verified",
  "payment_rejected",
  "payment_disputed",
  "payment_dispute_cleared",
  "dues_soon",
  "dues_overdue",
  "dues_reminder",
  "closing_submitted",
  "closing_complete",
  "announcement_posted",
  "change_pending",
  "change_approved",
  "change_rejected",
  "change_failed",
  "fine_created",
  "fine_paid",
  "fine_waived",
  "vote_opened",
  "vote_passed",
  "vote_not_passed",
  "vote_expired",
  "payment_edited",
  "payment_deleted",
  "account_credited",
  "account_debited",
] as const;
export type KnownType = (typeof KNOWN_TYPES)[number];

export const isKnownType = (type: string): type is KnownType =>
  (KNOWN_TYPES as readonly string[]).includes(type);

/** The arguments for the message of a type: amounts are shown as rupees, missing ones as empty. */
export function textArgs(
  params: Record<string, string | number | null>,
): Record<string, string | number> {
  const { amountPaise, ...rest } = params;
  return {
    ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v ?? ""])),
    amount: typeof amountPaise === "number" ? formatRupees(amountPaise) : "",
  };
}

export type DayGroup = "today" | "yesterday" | "earlier";

/** Which heading a notification sits under, by its IST calendar day. */
export function dayGroup(created: Date, now: Date): DayGroup {
  const day = istDate(created);
  const today = istDate(now);
  if (day === today) return "today";
  const yesterday = istDate(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  return day === yesterday ? "yesterday" : "earlier";
}
