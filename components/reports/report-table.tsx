import Link from "next/link";
import type { ReactNode } from "react";

export interface ReportColumn {
  label: string;
  /** Amounts line up on the right. */
  amount?: boolean;
}

export interface ReportRow {
  key: string;
  cells: ReactNode[];
  /** Where the record can be read; the first cell links there. */
  href?: string | null;
}

/**
 * The rows of a report: one card each on a phone, a ruled table on a wider screen and on paper.
 * The first column names the card.
 */
export function ReportTable({
  caption,
  columns,
  rows,
  empty,
}: {
  caption: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  empty: string;
}) {
  return (
    <section className="space-y-2" aria-label={caption}>
      <h2 className="font-serif text-lead">{caption}</h2>
      {rows.length === 0 ? (
        <p className="text-body text-ink-muted">{empty}</p>
      ) : (
        <table
          aria-label={caption}
          className="block w-full rounded-card border border-line md:table md:border-collapse print:table print:border-collapse print:text-meta"
        >
          <thead className="hidden md:table-header-group print:table-header-group">
            <tr>
              {columns.map((column) => (
                <th
                  key={column.label}
                  scope="col"
                  className={`border-b border-line px-3 py-2 font-medium ${column.amount ? "text-right" : "text-left"}`}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="block divide-y divide-line md:table-row-group print:table-row-group">
            {rows.map((row) => (
              <tr
                key={row.key}
                data-testid="report-row"
                className="block px-4 py-3 md:table-row md:p-0 print:table-row print:break-inside-avoid print:p-0"
              >
                {row.cells.map((cell, i) => {
                  const column = columns[i]!;
                  return (
                    <td
                      key={column.label}
                      className={`flex justify-between gap-3 break-words md:table-cell md:px-3 md:py-2 print:table-cell print:px-2 print:py-1 ${
                        column.amount ? "md:text-right print:text-right" : ""
                      } ${i === 0 ? "font-medium md:font-normal print:font-normal" : ""}`}
                    >
                      {i === 0 ? null : (
                        <span className="shrink-0 text-ink-muted md:hidden print:hidden">
                          {column.label}
                        </span>
                      )}
                      <span className={`min-w-0 ${i === 0 ? "" : "text-right"}`}>
                        {i === 0 && row.href ? (
                          <Link href={row.href} className="underline print:no-underline">
                            {cell}
                          </Link>
                        ) : (
                          cell
                        )}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The headline numbers of a report. */
export function Totals({ items }: { items: { label: string; value: string; testId?: string }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 print:grid-cols-3">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-card border border-line bg-surface px-3 py-2 print:bg-transparent"
        >
          <dt className="text-meta text-ink-muted">{item.label}</dt>
          <dd className="money text-lead break-words" data-testid={item.testId}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
