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

const asText = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

/** S16, for the approver of a waiting request: approve a schedule, reject, or leave it. */
export function Decision({
  loanId,
  borrower,
  requestedPaise,
  balancePaise,
  startCount,
  maxCount,
  today,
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
  labels: (typeof en)["approve"];
  common: (typeof en)["actions"];
}) {
  const router = useRouter();
  const startPaise = balancePaise > 0 ? Math.min(requestedPaise, balancePaise) : requestedPaise;
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  const [kept, setKept] = useState(false);
  const [amount, setAmount] = useState(asText(startPaise));
  const [count, setCount] = useState(startCount);
  const [first, setFirst] = useState("");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const paise = parseRupees(amount);
  // The member repays only what they receive: the approved amount less the 5% file charge.
  const fee = paise ? fileChargeOf(paise) : 0;
  const net = paise ? paise - fee : null;
  const overBalance = net !== null && net > balancePaise;
  const overAsked = paise !== null && paise > requestedPaise;
  const monthly = paise ? (equalSplit(paise, count, "2000-01-01")[0]?.amountPaise ?? null) : null;
  const dateOk = first === "" || first >= today;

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
          : code === "invalid_input"
            ? labels.errCount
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
    if (!paise || monthly === null) return setError(labels.errCount);
    if (!dateOk) return setError(labels.errDates);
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
            onChange={setAmount}
            hint={fill(labels.balance, { amount: formatRupees(balancePaise) })}
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-body font-medium">{labels.count}</span>
            <span className="flex items-center gap-3">
              <button
                type="button"
                aria-label={labels.fewer}
                disabled={count <= 1}
                onClick={() => setCount(count - 1)}
                className={stepButton}
              >
                <Minus size={20} aria-hidden="true" />
              </button>
              <output className="w-8 text-center font-serif text-title">{count}</output>
              <button
                type="button"
                aria-label={labels.more}
                disabled={count >= maxCount}
                onClick={() => setCount(count + 1)}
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
              onChange={(e) => setFirst(e.target.value)}
              className={inputClass}
            />
          </Field>
          <p className="text-meta text-ink-muted">{labels.firstDateHint}</p>
          {monthly !== null ? (
            <p data-testid="planned" className="text-body">
              {fill(labels.planned, { amount: formatRupees(monthly) })}
            </p>
          ) : null}
          <p data-testid="file-charge" className="text-meta text-ink-muted">
            {fill(labels.fileCharge, {
              fee: formatRupees(fee),
              net: formatRupees(net ?? 0),
              amount: formatRupees(paise ?? 0),
            })}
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
        body={
          first
            ? fill(labels.confirmBodyDate, { count, date: dmy(first) })
            : fill(labels.confirmBody, { count })
        }
        confirmLabel={labels.confirm}
        cancelLabel={common.cancel}
        busyLabel={common.working}
        busy={busy}
        onConfirm={() =>
          void send({
            decision: "approve",
            approvedPaise: paise,
            note: note.trim() || undefined,
            installments: count,
            ...(first ? { firstDueOn: first } : {}),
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
