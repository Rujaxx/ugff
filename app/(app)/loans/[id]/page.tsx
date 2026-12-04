import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { LoanBadge } from "@/components/loans/loan-badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { getLoanDetail } from "@/lib/services/loans";
import { CancelRequest } from "./cancel-request";

/** S16: one loan and what this viewer may do with it. */
export default async function LoanPage({ params, searchParams }: PageProps<"/loans/[id]">) {
  const session = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const loan = await getLoanDetail(getDb(), { id: session.memberId, role: session.role }, id).catch(
    (error: unknown) => {
      if (error instanceof AppError && error.code === "not_found") notFound();
      throw error;
    },
  );
  const labels = (await loadMessages(toLocale(await getLocale()))).loans;
  const justAsked = (await searchParams).requested === "1" && loan.status === "requested";

  const rows: [string, string][] = [
    [labels.detail.borrower, loan.memberName],
    [labels.detail.purpose, loan.purpose],
    [labels.detail.installmentsAsked, String(loan.installmentsRequested)],
    ...(loan.approvedPaise === null
      ? []
      : ([[labels.detail.asked, formatRupees(loan.requestedPaise)]] as [string, string][])),
  ];

  return (
    <div className="mx-auto max-w-xl space-y-5 pb-4">
      <Link href="/loans" className="inline-flex min-h-11 items-center text-body underline">
        {labels.detail.back}
      </Link>
      <header className="space-y-2 text-center">
        <h1 className="sr-only">{labels.detail.title}</h1>
        <p className="text-meta text-ink-muted">
          {loan.approvedPaise === null ? labels.detail.asked : labels.detail.approved}
        </p>
        <p className="font-serif text-money" data-testid="loan-amount">
          {formatRupees(loan.approvedPaise ?? loan.requestedPaise)}
        </p>
        <LoanBadge status={loan.status} label={labels.status[loan.status]} />
      </header>

      {justAsked ? (
        <p role="status" className="rounded-card border border-ok px-3 py-2 text-body text-ok">
          {labels.detail.notified}
        </p>
      ) : null}

      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 px-4 py-3">
            <dt className="shrink-0 text-ink-muted">{label}</dt>
            <dd className="text-right break-words">{value}</dd>
          </div>
        ))}
      </dl>

      {loan.viewer.canCancel ? (
        <CancelRequest
          loanId={loan.id}
          labels={labels.actions}
          body={fill(labels.actions.cancelBody, { amount: formatRupees(loan.requestedPaise) })}
        />
      ) : null}
    </div>
  );
}
