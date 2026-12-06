"use client";

import { useState } from "react";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import type { DiffRow } from "@/lib/audit-diff";

export interface SheetLabels {
  close: string;
  by: string;
  at: string;
  about: string;
  field: string;
  before: string;
  after: string;
  noValues: string;
}

/**
 * One line of the log. Tapping it opens a sheet with who, when and the values before and after
 * in two columns, the ones that changed marked.
 */
export function EntryButton({
  sentence,
  when,
  amount,
  by,
  about,
  rows,
  labels,
}: {
  sentence: string;
  when: string;
  amount: string | null;
  by: string;
  about: string | null;
  rows: DiffRow[];
  labels: SheetLabels;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="audit-entry"
        className="block min-h-14 w-full px-4 py-3 text-left"
      >
        <span className="block text-meta text-ink-muted">{when}</span>
        <span className="block text-body break-words">{sentence}</span>
        {amount ? <span className="block text-meta text-ink-muted">{amount}</span> : null}
      </button>
      <Sheet open={open} title={sentence} onClose={() => setOpen(false)}>
        <div className="space-y-4">
          <dl className="space-y-1 text-body">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{labels.by}</dt>
              <dd className="text-right">{by}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">{labels.at}</dt>
              <dd className="text-right">{when}</dd>
            </div>
            {about ? (
              <div className="flex justify-between gap-3">
                <dt className="text-ink-muted">{labels.about}</dt>
                <dd className="text-right">{about}</dd>
              </div>
            ) : null}
          </dl>
          {rows.length === 0 ? (
            <p className="text-body text-ink-muted">{labels.noValues}</p>
          ) : (
            <table className="w-full text-meta" data-testid="audit-values">
              <thead>
                <tr className="text-left text-ink-muted">
                  <th scope="col" className="py-1 pr-2 font-medium">
                    {labels.field}
                  </th>
                  <th scope="col" className="px-2 py-1 font-medium">
                    {labels.before}
                  </th>
                  <th scope="col" className="px-2 py-1 font-medium">
                    {labels.after}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label} className="border-t border-line align-top">
                    <th scope="row" className="py-1.5 pr-2 text-left font-normal break-words">
                      {row.label}
                    </th>
                    <td className="px-2 py-1.5 break-words">{row.before ?? "—"}</td>
                    <td
                      className={`px-2 py-1.5 break-words ${row.changed ? "bg-accent-soft font-medium" : ""}`}
                      data-changed={row.changed ? "true" : undefined}
                    >
                      {row.after ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <button type="button" onClick={() => setOpen(false)} className={`${buttonClass} w-full`}>
            {labels.close}
          </button>
        </div>
      </Sheet>
    </>
  );
}
