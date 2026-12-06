import { asc } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DateFilter, ReportFilters } from "@/components/reports/filters";
import { ReportShell } from "@/components/reports/report-shell";
import { ReportTable, Totals } from "@/components/reports/report-table";
import { inputClass } from "@/components/ui/field";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { fill } from "@/lib/fill";
import { dmy, monthLabel } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees as money } from "@/lib/money";
import { dayParam, memberParam } from "@/lib/report-params";
import { statementReport, type StatementLine } from "@/lib/services/reports";

/** S23: one member's dues, payments, loans and repayments. A member sees only their own. */
export default async function StatementPage({ searchParams }: PageProps<"/reports/statement">) {
  const session = await requireSession();
  const staff = session.role !== "member";
  const query = await searchParams;
  const from = dayParam(query, "from");
  const to = dayParam(query, "to");
  const db = getDb();
  const report = await statementReport(db, {
    viewer: { id: session.memberId, role: session.role },
    memberId: staff ? memberParam(query) : undefined,
    from,
    to,
  }).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const everyone = staff
    ? await db
        .select({ id: members.id, name: members.name })
        .from(members)
        .orderBy(asc(members.name))
    : [];

  const locale = toLocale(await getLocale());
  const all = await loadMessages(locale);
  const labels = all.reports;
  const text = labels.statement;

  const entry = (line: StatementLine) => {
    if (line.kind === "due") {
      return fill(text.kinds.due, { month: monthLabel(line.period!, locale) });
    }
    return [
      text.kinds[line.kind],
      line.method ? all.payments.methods[line.method as "cash" | "upi" | "bank"] : null,
      line.receiptNo,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const state = (line: StatementLine) => {
    if (line.reversal) return text.status.reversal;
    if (line.status === "partial") return fill(text.partPaid, { amount: money(line.paidPaise!) });
    return text.status[line.status as keyof typeof text.status];
  };

  const covers = [
    report.member.name,
    from ? fill(labels.from, { date: dmy(from) }) : null,
    to ? fill(labels.to, { date: dmy(to) }) : null,
    from || to ? null : labels.allDates,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ReportShell
      title={text.title}
      covers={covers}
      filters={
        <ReportFilters action="/reports/statement" submit={labels.show}>
          {staff ? (
            <label className="block space-y-1.5">
              <span className="block text-body font-medium">{text.member}</span>
              <select name="memberId" defaultValue={report.member.id} className={inputClass}>
                {everyone.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <DateFilter name="from" label={labels.fromLabel} value={from} />
          <DateFilter name="to" label={labels.toLabel} value={to} />
        </ReportFilters>
      }
    >
      <Totals
        items={[
          { label: text.totals.due, value: money(report.totals.duePaise) },
          { label: text.totals.paid, value: money(report.totals.paidPaise), testId: "total-paid" },
          { label: text.totals.borrowed, value: money(report.totals.borrowedPaise) },
          { label: text.totals.repaid, value: money(report.totals.repaidPaise) },
          { label: text.totals.duesNow, value: money(report.now.duesBalancePaise) },
          { label: text.totals.loanNow, value: money(report.now.loanOutstandingPaise) },
        ]}
      />
      <ReportTable
        caption={text.entries}
        empty={text.empty}
        columns={[
          { label: text.columns.entry },
          { label: text.columns.date },
          { label: text.columns.amount, amount: true },
          { label: text.columns.status },
        ]}
        rows={report.lines.map((line) => ({
          key: `${line.kind}-${line.id}`,
          href: line.href,
          cells: [entry(line), dmy(line.date), money(line.amountPaise), state(line)],
        }))}
      />
    </ReportShell>
  );
}
