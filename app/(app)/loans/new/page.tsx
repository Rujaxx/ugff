import Link from "next/link";
import { getLocale } from "next-intl/server";
import { buttonClass } from "@/components/ui/state-panel";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { fundBalance } from "@/lib/fund";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { ACTIVE_LOAN_STATUSES, listLoans } from "@/lib/services/loans";
import { getSettings } from "@/lib/services/settings";
import { RequestForm } from "./request-form";

const STEPPER_MAX = 24;

/** S15: ask for a loan. With one already active, the screen says so and links to it. */
export default async function NewLoanPage() {
  const session = await requireSession();
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const labels = (await loadMessages(toLocale(await getLocale()))).loans;
  const active = (await listLoans(db, { viewer, memberId: session.memberId })).find(
    (l) => l.memberId === session.memberId && ACTIVE_LOAN_STATUSES.includes(l.status),
  );
  const settings = await getSettings(db);
  const balance = session.role === "member" ? null : await fundBalance(db);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href="/loans" className="inline-flex min-h-11 items-center text-body underline">
        {labels.new.back}
      </Link>
      {active ? (
        <section className="space-y-3">
          <h1 className="font-serif text-title">{labels.new.blockedTitle}</h1>
          <p className="text-body">{labels.list.blocked}</p>
          <Link href={`/loans/${active.id}`} className={buttonClass}>
            {labels.new.openLoan}
          </Link>
        </section>
      ) : (
        <>
          <h1 className="font-serif text-title">{labels.new.title}</h1>
          <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
          {balance === null ? null : (
            <p className="text-body" data-testid="group-balance">
              {fill(labels.new.balance, { amount: formatRupees(balance) })}
            </p>
          )}
          <RequestForm
            labels={labels.new}
            maxAmountPaise={settings.loanMaxAmountPaise}
            maxCount={Math.min(STEPPER_MAX, settings.loanMaxInstallments ?? STEPPER_MAX)}
          />
        </>
      )}
    </div>
  );
}
