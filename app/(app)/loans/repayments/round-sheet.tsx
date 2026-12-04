"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { formatRupees, parseRupees } from "@/lib/money";
import type en from "@/messages/en/loans.json";

type Method = "cash" | "upi" | "bank";

export interface RoundRow {
  loanId: string;
  name: string;
  availablePaise: number;
  suggestedPaise: number;
  /** The payout date: nothing can be paid back before it. */
  earliest: string;
  meta: string;
}

interface Entry {
  picked?: boolean;
  amount?: string;
  reference?: string;
  error?: string;
}

/** The most that goes in one bulk call. */
const MAX_BATCH = 50;

export function RoundSheet({
  rows,
  today,
  labels,
  dateError,
  methods,
}: {
  rows: RoundRow[];
  today: string;
  labels: (typeof en)["round"];
  dateError: string;
  methods: Record<Method, string>;
}) {
  const router = useRouter();
  const [method, setMethod] = useState<Method>("cash");
  const [date, setDate] = useState(today);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const entry = (row: RoundRow) => entries[row.loanId] ?? {};
  const amountText = (row: RoundRow) => entry(row).amount ?? String(row.suggestedPaise / 100);
  const picked = rows.filter((r) => entry(r).picked);
  const count = picked.length;
  const total = formatRupees(picked.reduce((sum, r) => sum + (parseRupees(amountText(r)) ?? 0), 0));

  const change = (loanId: string, patch: Entry) =>
    setEntries((all) => ({ ...all, [loanId]: { ...all[loanId], error: undefined, ...patch } }));

  /** Mark what is wrong before anything is sent. */
  function review() {
    setSummary(null);
    setError(null);
    let good = true;
    for (const row of picked) {
      const paise = parseRupees(amountText(row));
      const problem =
        !paise || paise > row.availablePaise
          ? labels.errAmount
          : method !== "cash" && !entry(row).reference?.trim()
            ? labels.errReference
            : date < row.earliest || date > today || !date
              ? dateError
              : null;
      if (problem) {
        good = false;
        change(row.loanId, { error: problem });
      }
    }
    if (good) setAsking(true);
  }

  async function send() {
    if (busy) return;
    const sent = picked;
    setBusy(true);
    try {
      const response = await fetch("/api/loan-repayments/bulk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: sent.map((r) => ({
            loanId: r.loanId,
            amountPaise: parseRupees(amountText(r)),
            method,
            reference: method === "cash" ? undefined : entry(r).reference?.trim(),
            paidOn: date,
          })),
        }),
      });
      if (!response.ok) return setError(labels.errAll);
      const { data } = (await response.json()) as {
        data: {
          succeeded: number;
          failed: number;
          results: { index: number; ok: boolean; code?: string }[];
        };
      };
      const reasons: Record<string, string> = {
        duplicate_payment: labels.errDuplicate,
        limit_exceeded: labels.errAmount,
        invalid_input: labels.errInvalid,
        wrong_state: labels.errChanged,
      };
      // Recorded rows start fresh; failed ones keep what was typed and stay ticked.
      setEntries((all) => {
        const next = { ...all };
        for (const result of data.results) {
          const id = sent[result.index]!.loanId;
          if (result.ok) delete next[id];
          else next[id] = { ...next[id], error: reasons[result.code ?? ""] ?? labels.errFailed };
        }
        return next;
      });
      setSummary(fill(labels.summary, { ok: data.succeeded, failed: data.failed }));
      router.refresh();
    } catch {
      setError(labels.errAll);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <div className="space-y-4 pb-24">
      {summary ? (
        <p role="status" className="rounded-card border border-line px-3 py-2 text-body">
          {summary}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">{labels.none}</p>
      ) : (
        <>
          <MethodSegmented<Method>
            label={labels.method}
            value={method}
            onChange={setMethod}
            options={(["cash", "upi", "bank"] as const).map((m) => ({
              value: m,
              label: methods[m],
            }))}
          />
          <Field id="round-date" label={labels.date}>
            <input
              id="round-date"
              type="date"
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputClass}
            />
          </Field>
          <label className="flex min-h-11 items-center gap-3 px-4">
            <input
              type="checkbox"
              checked={count > 0 && count === Math.min(rows.length, MAX_BATCH)}
              onChange={(e) => {
                const on = e.target.checked;
                rows.slice(0, MAX_BATCH).forEach((r) => change(r.loanId, { picked: on }));
              }}
              className="size-6 accent-accent"
            />
            <span className="text-body">{labels.selectAll}</span>
          </label>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {rows.map((row) => (
              <li key={row.loanId} data-testid="round-row" className="space-y-2 p-3">
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={entry(row).picked ?? false}
                    disabled={!entry(row).picked && count >= MAX_BATCH}
                    onChange={(e) => change(row.loanId, { picked: e.target.checked })}
                    aria-label={fill(labels.selectLabel, { name: row.name })}
                    className="size-6 shrink-0 accent-accent"
                  />
                  <span className="min-w-0">
                    <span className="block text-body font-medium">{row.name}</span>
                    <span className="block text-meta text-ink-muted">{row.meta}</span>
                  </span>
                </label>
                {entry(row).picked ? (
                  <div className="space-y-2 pl-9">
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={fill(labels.amountLabel, { name: row.name })}
                      value={amountText(row)}
                      onChange={(e) => change(row.loanId, { amount: e.target.value })}
                      className={inputClass}
                    />
                    {method === "cash" ? null : (
                      <input
                        type="text"
                        maxLength={100}
                        aria-label={fill(labels.referenceLabel, { name: row.name })}
                        placeholder={labels.errReference}
                        value={entry(row).reference ?? ""}
                        onChange={(e) => change(row.loanId, { reference: e.target.value })}
                        className={inputClass}
                      />
                    )}
                  </div>
                ) : null}
                {entry(row).error ? (
                  <p role="alert" className="pl-9 text-meta text-bad">
                    {entry(row).error}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}

      {count > 0 ? (
        <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-page px-4 py-3 md:bottom-0 md:left-60">
          <div className="mx-auto max-w-xl space-y-2">
            <p className="text-body" data-testid="round-selected">
              {fill(labels.selected, { count, total })}
            </p>
            <button type="button" onClick={review} className={`${buttonClass} w-full`}>
              {fill(labels.submit, { count, total })}
            </button>
          </div>
        </div>
      ) : null}

      <ConfirmSheet
        open={asking}
        title={fill(labels.confirmTitle, { count })}
        body={fill(labels.confirmBody, { total })}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void send()}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
