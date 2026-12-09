"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { formatRupees, parseRupees } from "@/lib/money";
import type en from "@/messages/en/loans.json";

type Method = "cash" | "upi" | "bank";

/** S16: staff record money the borrower paid back. */
export function RecordRepayment({
  loanId,
  borrower,
  availablePaise,
  suggestedPaise,
  today,
  earliest,
  needsConfirmation,
  labels,
  methods,
  common,
  payoff,
}: {
  loanId: string;
  borrower: string;
  /** What is still owed, less what is already recorded and waiting. */
  availablePaise: number;
  suggestedPaise: number;
  today: string;
  earliest: string;
  needsConfirmation: boolean;
  labels: (typeof en)["repay"];
  methods: Record<Method, string>;
  common: (typeof en)["actions"];
  /** Pay the whole of what is owed: the amount is fixed and it goes to the payoff route. */
  payoff?: (typeof en)["payoff"];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: string; text: string } | null>(null);
  const tooMuch = fill(labels.errAmount, { amount: formatRupees(availablePaise) });

  function show() {
    setAmount(String((payoff ? availablePaise : suggestedPaise) / 100));
    setMethod("cash");
    setReference("");
    setDate(today);
    setError(null);
    setOpen(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const paise = parseRupees(amount);
    if (!paise || paise > availablePaise) return setError({ field: "amount", text: tooMuch });
    if (method !== "cash" && !reference.trim()) {
      return setError({ field: "reference", text: labels.errReference });
    }
    if (!date || date < earliest || date > today) {
      return setError({ field: "date", text: labels.errDate });
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/loans/${loanId}/${payoff ? "payoff" : "repayments"}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          amountPaise: paise,
          method,
          reference: reference.trim() || undefined,
          paidOn: date,
        }),
      });
      if (response.ok) {
        setOpen(false);
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = json?.error?.code;
      if (code === "duplicate_payment") {
        setError({ field: "reference", text: labels.errDuplicate });
      } else if (code === "period_closed") {
        setError({ field: "date", text: labels.errClosed });
      } else if (payoff && code === "wrong_state") {
        setError({ field: "form", text: payoff.stale });
        router.refresh();
      } else if (code === "limit_exceeded") {
        setError({ field: "amount", text: tooMuch });
        router.refresh();
      } else {
        setError({ field: "form", text: code === "wrong_state" ? common.changed : common.failed });
        router.refresh();
      }
    } catch {
      setError({ field: "form", text: common.failed });
    } finally {
      setBusy(false);
    }
  }

  const errorOn = (field: string) => (error?.field === field ? error.text : null);

  return (
    <>
      <div
        className={payoff ? "" : "sticky bottom-16 border-t border-line bg-page pt-3 md:bottom-0"}
      >
        <button
          type="button"
          onClick={show}
          className={
            payoff
              ? "min-h-12 w-full rounded-card border border-line text-body"
              : `${buttonClass} w-full`
          }
        >
          {payoff ? payoff.open : labels.open}
        </button>
      </div>
      <Sheet
        open={open}
        title={fill(payoff ? payoff.title : labels.title, { name: borrower })}
        onClose={() => setOpen(false)}
        busy={busy}
      >
        <form onSubmit={submit} noValidate className="space-y-4">
          {payoff ? (
            <p data-testid="payoff-owed" className="font-serif text-title">
              {fill(payoff.owed, { amount: formatRupees(availablePaise) })}
            </p>
          ) : (
            <AmountField
              id="repaid"
              label={labels.amount}
              value={amount}
              onChange={setAmount}
              error={errorOn("amount")}
              hint={fill(labels.available, { amount: formatRupees(availablePaise) })}
            />
          )}
          <MethodSegmented<Method>
            label={labels.method}
            value={method}
            onChange={setMethod}
            options={(["cash", "upi", "bank"] as const).map((m) => ({
              value: m,
              label: methods[m],
            }))}
          />
          {method === "cash" ? null : (
            <Field id="repay-reference" label={labels.reference} error={errorOn("reference")}>
              <input
                id="repay-reference"
                value={reference}
                maxLength={100}
                onChange={(e) => setReference(e.target.value)}
                className={inputClass}
              />
            </Field>
          )}
          <Field id="repaid-on" label={labels.date} error={errorOn("date")}>
            <input
              id="repaid-on"
              type="date"
              min={earliest}
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputClass}
            />
          </Field>
          <p className="text-meta text-ink-muted">
            {needsConfirmation ? labels.pendingNote : labels.postedNote}
          </p>
          {errorOn("form") ? (
            <p role="alert" className="text-body text-bad">
              {errorOn("form")}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {busy ? common.working : payoff ? payoff.submit : labels.submit}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className="min-h-12 w-full rounded-card border border-line text-body"
          >
            {common.cancel}
          </button>
        </form>
      </Sheet>
    </>
  );
}
