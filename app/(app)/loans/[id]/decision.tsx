"use client";

import { Loader2, Minus, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AmountField } from "@/components/ui/amount-field";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { fileChargeOf } from "@/lib/loan-fee";
import { equalSplit } from "@/lib/loan-schedule";
import { formatRupees, parseRupees } from "@/lib/money";
import type en from "@/messages/en/loans.json";

const secondary =
  "inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body disabled:opacity-40";
const stepButton =
  "inline-flex size-12 items-center justify-center rounded-card border border-line disabled:opacity-40";

interface Row {
  dueDate: string;
  amount: string;
}

const asText = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

function split(paise: number | null, count: number, first: string): Row[] {
  const plan = paise && first ? equalSplit(paise, count, first) : [];
  if (plan.length === 0) return Array.from({ length: count }, () => ({ dueDate: "", amount: "" }));
  return plan.map((i) => ({ dueDate: i.dueDate, amount: asText(i.amountPaise) }));
}

/** S16, for the approver of a waiting request: approve a schedule, reject, or leave it. */
export function Decision({
  loanId,
  borrower,
  requestedPaise,
  balancePaise,
  startCount,
  maxCount,
  today,
  firstDue,
  labels,
  common,
}: {
  loanId: string;
  borrower: string;
  requestedPaise: number;
  balancePaise: number;
  startCount: number;
  maxCount: number;
  today: string;
  firstDue: string;
  labels: (typeof en)["approve"];
  common: (typeof en)["actions"];
}) {
  const router = useRouter();
  const startPaise = balancePaise > 0 ? Math.min(requestedPaise, balancePaise) : requestedPaise;
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  const [kept, setKept] = useState(false);
  const [amount, setAmount] = useState(asText(startPaise));
  const [count, setCount] = useState(startCount);
  const [first, setFirst] = useState(firstDue);
  const [rows, setRows] = useState(() =>
    split(startPaise ? startPaise - fileChargeOf(startPaise) : null, startCount, firstDue),
  );
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const paise = parseRupees(amount);
  const amounts = rows.map((r) => parseRupees(r.amount));
  const total = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  // The member repays only what they receive: the approved amount less the 5% file charge.
  const fee = paise ? fileChargeOf(paise) : 0;
  const net = paise ? paise - fee : null;
  const overBalance = net !== null && net > balancePaise;
  const overAsked = paise !== null && paise > requestedPaise;
  const matches = net !== null && net > 0 && total === net && amounts.every((a) => a);
  const datesInOrder = rows.every(
    (r, i) => r.dueDate >= today && (i === 0 || r.dueDate > rows[i - 1]!.dueDate),
  );

  function resplit(next: { amount?: string; count?: number; first?: string }) {
    const a = next.amount ?? amount;
    const c = next.count ?? count;
    const f = next.first ?? first;
    setAmount(a);
    setCount(c);
    setFirst(f);
    const approved = parseRupees(a);
    setRows(split(approved ? approved - fileChargeOf(approved) : null, c, f));
  }

  /** Editing any line but the last moves the difference into the last one. */
  function editAmount(index: number, text: string) {
    const next = rows.map((r, i) => (i === index ? { ...r, amount: text } : r));
    const last = next.length - 1;
    if (index !== last && net !== null) {
      const others = next.slice(0, last).reduce((sum, r) => sum + (parseRupees(r.amount) ?? 0), 0);
      next[last] = { ...next[last]!, amount: net > others ? asText(net - others) : "0" };
    }
    setRows(next);
  }

  async function send(body: unknown) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/loans/${loanId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        setOpen(null);
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = json?.error?.code;
      setError(
        code === "insufficient_funds"
          ? labels.errFunds
          : code === "installments_mismatch"
            ? labels.errSum
            : code === "limit_exceeded"
              ? labels.errLimit
              : code === "wrong_state"
                ? common.changed
                : common.failed,
      );
      if (code === "wrong_state" || code === "insufficient_funds") router.refresh();
    } catch {
      setError(common.failed);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!matches) return setError(labels.errSum);
    if (!datesInOrder) return setError(labels.errDates);
    setError(null);
    setAsking(true);
  }

  function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!note.trim()) return setError(labels.errNote);
    void send({ decision: "reject", note: note.trim() });
  }

  function show(which: "approve" | "reject") {
    setError(null);
    setNote("");
    setKept(false);
    setOpen(which);
  }

  const alert = error ? (
    <p role="alert" className="text-body text-bad">
      {error}
    </p>
  ) : null;

  return (
    <div className="space-y-2">
      {kept ? (
        <p role="status" className="text-body text-ink-muted">
          {labels.kept}
        </p>
      ) : null}
      <button type="button" onClick={() => show("approve")} className={`${buttonClass} w-full`}>
        {labels.open}
      </button>
      <button type="button" onClick={() => show("reject")} className={secondary}>
        {labels.reject}
      </button>
      <button
        type="button"
        onClick={() => setKept(true)}
        className="min-h-11 w-full text-body underline"
      >
        {labels.keep}
      </button>

      <Sheet
        open={open === "approve"}
        title={labels.title}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        <form onSubmit={review} noValidate className="space-y-4">
          {overBalance || overAsked ? (
            <p role="alert" className="text-body text-bad">
              {overBalance ? labels.overBalance : labels.overAsked}
            </p>
          ) : null}
          <AmountField
            id="approved"
            label={labels.amount}
            value={amount}
            onChange={(value) => resplit({ amount: value })}
            hint={fill(labels.balance, { amount: formatRupees(balancePaise) })}
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-body font-medium">{labels.count}</span>
            <span className="flex items-center gap-3">
              <button
                type="button"
                aria-label={labels.fewer}
                disabled={count <= 1}
                onClick={() => resplit({ count: count - 1 })}
                className={stepButton}
              >
                <Minus size={20} aria-hidden="true" />
              </button>
              <output className="w-8 text-center font-serif text-title">{count}</output>
              <button
                type="button"
                aria-label={labels.more}
                disabled={count >= maxCount}
                onClick={() => resplit({ count: count + 1 })}
                className={stepButton}
              >
                <Plus size={20} aria-hidden="true" />
              </button>
            </span>
          </div>
          <Field id="first-due" label={labels.firstDate}>
            <input
              id="first-due"
              type="date"
              min={today}
              value={first}
              onChange={(e) => resplit({ first: e.target.value })}
              className={inputClass}
            />
          </Field>
          <button type="button" onClick={() => resplit({})} className={secondary}>
            {labels.split}
          </button>
          <ol className="space-y-2">
            {rows.map((row, index) => (
              <li key={index} className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  aria-label={fill(labels.dateLabel, { n: index + 1 })}
                  min={today}
                  value={row.dueDate}
                  onChange={(e) =>
                    setRows(
                      rows.map((r, i) => (i === index ? { ...r, dueDate: e.target.value } : r)),
                    )
                  }
                  className={inputClass}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={fill(labels.amountLabel, { n: index + 1 })}
                  value={row.amount}
                  onChange={(e) => editAmount(index, e.target.value)}
                  className={`${inputClass} text-right`}
                />
              </li>
            ))}
          </ol>
          <p
            data-testid="split-total"
            className={`text-body ${matches ? "text-ok" : "text-bad"}`}
            aria-live="polite"
          >
            {fill(labels.total, { total: formatRupees(total), amount: formatRupees(net ?? 0) })}
          </p>
          <p data-testid="file-charge" className="text-meta text-ink-muted">
            {fill(labels.fileCharge, { fee: formatRupees(fee), net: formatRupees(net ?? 0) })}
          </p>
          <Field id="decision-note" label={labels.note}>
            <textarea
              id="decision-note"
              rows={2}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          {alert}
          <button
            type="submit"
            disabled={busy || overBalance || overAsked || !paise}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {fill(labels.submit, { amount: formatRupees(paise ?? 0) })}
          </button>
          <button type="button" onClick={() => setOpen(null)} className={secondary}>
            {common.cancel}
          </button>
        </form>
      </Sheet>

      <ConfirmSheet
        open={asking}
        title={fill(labels.confirmTitle, { amount: formatRupees(paise ?? 0), name: borrower })}
        body={fill(labels.confirmBody, {
          count,
          date: rows[0]?.dueDate ? dmy(rows[0].dueDate) : "",
        })}
        confirmLabel={labels.confirm}
        cancelLabel={common.cancel}
        busyLabel={common.working}
        busy={busy}
        onConfirm={() =>
          void send({
            decision: "approve",
            approvedPaise: paise,
            note: note.trim() || undefined,
            installments: rows.map((r, i) => ({ dueDate: r.dueDate, amountPaise: amounts[i] })),
          })
        }
        onCancel={() => setAsking(false)}
      />

      <Sheet
        open={open === "reject"}
        title={labels.rejectTitle}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        <form onSubmit={reject} noValidate className="space-y-3">
          <Field id="reject-note" label={labels.rejectReason}>
            <textarea
              id="reject-note"
              rows={3}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          {alert}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {labels.rejectSubmit}
          </button>
          <button type="button" onClick={() => setOpen(null)} disabled={busy} className={secondary}>
            {common.cancel}
          </button>
        </form>
      </Sheet>
    </div>
  );
}
