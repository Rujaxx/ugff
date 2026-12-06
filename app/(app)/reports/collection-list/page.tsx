import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DateFilter, ReportFilters } from "@/components/reports/filters";
import { ReportShell } from "@/components/reports/report-shell";
import { ReportTable, Totals } from "@/components/reports/report-table";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { monthLabel } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees as money } from "@/lib/money";
import { periodParam } from "@/lib/report-params";
import type { DueRow } from "@/lib/services/dues";
import { collectionReport } from "@/lib/services/reports";

/** S23, CAS-23: who has paid, paid in part or not paid in a month, to go through at a meeting. */
export default async function CollectionListPage({
  searchParams,
}: PageProps<"/reports/collection-list">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const period = periodParam(await searchParams, new Date());
  const report = await collectionReport(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    period,
  });
  const locale = toLocale(await getLocale());
  const labels = (await loadMessages(locale)).reports;
  const text = labels.list;

  const groups: { key: "paid" | "partial" | "pending"; rows: DueRow[] }[] = [
    { key: "paid", rows: report.rows.filter((r) => r.balancePaise === 0) },
    { key: "partial", rows: report.rows.filter((r) => r.balancePaise > 0 && r.paidPaise > 0) },
    { key: "pending", rows: report.rows.filter((r) => r.balancePaise > 0 && r.paidPaise === 0) },
  ];

  return (
    <ReportShell
      title={text.title}
      covers={monthLabel(period, locale)}
      filters={
        <ReportFilters action="/reports/collection-list" submit={labels.show}>
          <DateFilter name="period" type="month" label={labels.month} value={period} />
        </ReportFilters>
      }
    >
      <Totals
        items={[
          { label: labels.collection.expected, value: money(report.expectedPaise) },
          { label: labels.collection.collected, value: money(report.collectedPaise) },
          { label: labels.collection.pending, value: money(report.pendingPaise) },
        ]}
      />
      {groups.map((group) => (
        <div key={group.key} data-testid={`list-${group.key}`}>
          <ReportTable
            caption={fill(text[group.key], { count: group.rows.length })}
            empty={text.none}
            columns={[
              { label: labels.collection.member },
              { label: labels.collection.collected, amount: true },
              { label: labels.collection.pending, amount: true },
            ]}
            rows={group.rows.map((row) => ({
              key: row.id,
              cells: [row.memberName, money(row.paidPaise), money(row.balancePaise)],
            }))}
          />
        </div>
      ))}
    </ReportShell>
  );
}
