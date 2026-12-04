import { Badge, type Tone } from "@/components/ui/badge";
import { dmy } from "@/lib/format";
import type { Messages } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import type { LoanDetail } from "@/lib/services/loans";

const TONE: Record<string, Tone> = {
  pending_verification: "info",
  verified: "neutral",
  rejected: "bad",
  reversed: "neutral",
};

type Status = "pending_verification" | "verified" | "rejected" | "reversed";

/** The money paid back on one loan, newest first. */
export function RepaymentList({ loan, messages }: { loan: LoanDetail; messages: Messages }) {
  const text = messages.loans.detail;
  const payments = messages.payments;
  return (
    <section className="space-y-2" aria-label={text.repayments}>
      <h2 className="font-serif text-lead">{text.repayments}</h2>
      {loan.repayments.length === 0 ? (
        <p className="text-body text-ink-muted">{text.noRepayments}</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {loan.repayments.map((r) => (
            <li key={r.id} data-testid="repayment" className="space-y-1 px-4 py-3">
              <p className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{formatRupees(r.amountPaise)}</span>
                <span className="flex gap-2">
                  <Badge tone={TONE[r.status] ?? "neutral"}>
                    {payments.list.status[r.status as Status]}
                  </Badge>
                  {r.memberResponse === "disputed" ? (
                    <Badge tone="bad">{payments.list.status.disputed}</Badge>
                  ) : null}
                </span>
              </p>
              <p className="text-meta text-ink-muted">
                {[
                  dmy(r.paidOn),
                  payments.methods[r.method as "cash" | "upi" | "bank"],
                  r.reference,
                  r.receiptNo,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
