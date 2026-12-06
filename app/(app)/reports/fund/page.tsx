import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DateFilter, ReportFilters } from "@/components/reports/filters";
import { ReportShell } from "@/components/reports/report-shell";
import { ReportTable, Totals } from "@/components/reports/report-table";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees as money } from "@/lib/money";
import { dayParam } from "@/lib/report-params";
import { istDate } from "@/lib/services/dues";
import { fundPositionReport } from "@/lib/services/reports";

/** S23: where the fund stands and what moved in a period; this month unless another is asked. */
export default async function FundReportPage({ searchParams }: PageProps<"/reports/fund">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const query = await searchParams;
  const today = istDate(new Date());
  const from = dayParam(query, "from") ?? `${today.slice(0, 7)}-01`;
  const to = dayParam(query, "to") ?? today;
  const report = await fundPositionReport(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    from,
    to,
  });
  const all = await loadMessages(toLocale(await getLocale()));
  const labels = all.reports;
  const text = labels.fund;

  return (
    <ReportShell
      title={text.title}
      covers={`${fill(labels.from, { date: dmy(from) })} · ${fill(labels.to, { date: dmy(to) })}`}
      filters={
        <ReportFilters action="/reports/fund" submit={labels.show}>
          <DateFilter name="from" label={labels.fromLabel} value={from} />
          <DateFilter name="to" label={labels.toLabel} value={to} />
        </ReportFilters>
      }
    >
      <Totals
        items={[
          { label: text.brought, value: money(report.broughtForwardPaise) },
          { label: text.in, value: money(report.inPaise) },
          { label: text.out, value: money(report.outPaise) },
          { label: text.closing, value: money(report.closingPaise), testId: "closing" },
          { label: text.cash, value: money(report.cashPaise), testId: "cash" },
          { label: text.bank, value: money(report.bankPaise), testId: "bank" },
          { label: text.loans, value: money(report.loansOutstandingPaise), testId: "lent" },
        ]}
      />
      <ReportTable
        caption={text.movement}
        empty={text.noMovement}
        columns={[{ label: text.kind }, { label: text.net, amount: true }]}
        rows={report.categories.map((row) => ({
          key: row.category,
          cells: [
            all.cashbook.categories[row.category as keyof typeof all.cashbook.categories],
            money(row.netPaise),
          ],
        }))}
      />
      <ReportTable
        caption={fill(text.expenses, { amount: money(report.expensesPaise) })}
        empty={text.noExpenses}
        columns={[{ label: text.category }, { label: text.amount, amount: true }]}
        rows={report.expenses.map((row) => ({
          key: row.category,
          cells: [row.category, money(row.amountPaise)],
        }))}
      />
    </ReportShell>
  );
}
