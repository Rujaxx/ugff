import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DateFilter, ReportFilters } from "@/components/reports/filters";
import { ReportShell } from "@/components/reports/report-shell";
import { ReportTable, Totals } from "@/components/reports/report-table";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { monthLabel } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees as money } from "@/lib/money";
import { periodParam } from "@/lib/report-params";
import { collectionReport } from "@/lib/services/reports";

/** S23: expected, collected and pending for a month. Not for members. */
export default async function CollectionPage({ searchParams }: PageProps<"/reports/collection">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const period = periodParam(await searchParams, new Date());
  const report = await collectionReport(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    period,
  });
  const locale = toLocale(await getLocale());
  const labels = (await loadMessages(locale)).reports;
  const text = labels.collection;

  return (
    <ReportShell
      title={text.title}
      covers={monthLabel(period, locale)}
      filters={
        <ReportFilters action="/reports/collection" submit={labels.show}>
          <DateFilter name="period" type="month" label={labels.month} value={period} />
        </ReportFilters>
      }
    >
      <Totals
        items={[
          { label: text.expected, value: money(report.expectedPaise), testId: "expected" },
          { label: text.collected, value: money(report.collectedPaise), testId: "collected" },
          { label: text.pending, value: money(report.pendingPaise), testId: "pending" },
          { label: text.paidCount, value: `${report.paidCount} / ${report.count}` },
          { label: text.partialCount, value: String(report.partialCount) },
          { label: text.overdueCount, value: String(report.overdueCount) },
        ]}
      />
      <ReportTable
        caption={text.members}
        empty={labels.noDues}
        columns={[
          { label: text.member },
          { label: text.expected, amount: true },
          { label: text.collected, amount: true },
          { label: text.pending, amount: true },
          { label: text.status },
        ]}
        rows={report.rows.map((row) => ({
          key: row.id,
          cells: [
            row.memberName,
            money(row.amountDuePaise),
            money(row.paidPaise),
            money(row.balancePaise),
            labels.dueStatus[row.status],
          ],
        }))}
      />
    </ReportShell>
  );
}
