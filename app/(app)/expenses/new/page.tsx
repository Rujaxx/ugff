import Link from "next/link";
import { getLocale } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { fundBalance } from "@/lib/fund";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { maySubmitExpense } from "@/lib/services/expenses";
import { getSettings } from "@/lib/services/settings";
import { ExpenseForm } from "./expense-form";

/** S17: ask for money the group is to spend. Members only while the Chairman allows it. */
export default async function NewExpensePage() {
  const session = await requireSession();
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const labels = (await loadMessages(toLocale(await getLocale()))).expenses.new;
  const allowed = await maySubmitExpense(db, viewer);
  const { expenseCategories } = await getSettings(db);
  const balance = session.role === "member" ? null : await fundBalance(db);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href="/expenses" className="inline-flex min-h-11 items-center text-body underline">
        {labels.back}
      </Link>
      <h1 className="font-serif text-title">{labels.title}</h1>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
      {allowed ? (
        <>
          {balance === null ? null : (
            <p className="text-body" data-testid="group-balance">
              {fill(labels.balance, { amount: formatRupees(balance) })}
            </p>
          )}
          <ExpenseForm labels={labels} categories={expenseCategories} />
        </>
      ) : (
        <p className="text-body">{labels.errForbidden}</p>
      )}
    </div>
  );
}
