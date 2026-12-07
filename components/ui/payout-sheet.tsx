"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { formatRupees } from "@/lib/money";
import type en from "@/messages/en/loans.json";

type Method = "cash" | "upi" | "bank";

/** For an approved loan (S16) or expense (S17): record that the money left the fund. */
export function PayoutSheet({
  url,
  dateField,
  amount,
  balancePaise,
  today,
  earliest,
  labels,
  common,
}: {
  url: string;
  /** What the route calls the day the money left. */
  dateField: "disbursedOn" | "paidOn";
  /** The approved amount, formatted. */
  amount: string;
  balancePaise: number;
  today: string;
  earliest: string;
  labels: (typeof en)["disburse"];
  common: (typeof en)["actions"];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<
    "reference" | "duplicate" | "date" | "closed" | "funds" | "changed" | "failed" | null
  >(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (method !== "cash" && !reference.trim()) return setError("reference");
    if (!date || date < earliest || date > today) return setError("date");
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          method,
          reference: reference.trim() || undefined,
          [dateField]: date,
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
      setError(
        code === "period_closed"
          ? "closed"
          : code === "insufficient_funds"
            ? "funds"
            : code === "duplicate_payment"
              ? "duplicate"
              : code === "wrong_state"
                ? "changed"
                : "failed",
      );
      router.refresh();
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  }

  const message = {
    reference: labels.errReference,
    duplicate: labels.errDuplicate,
    date: labels.errDate,
    closed: labels.errClosed,
    // After a refusal the page is refreshed, so this is the balance as it is now.
    funds: fill(labels.errFunds, { amount: formatRupees(balancePaise) }),
    changed: common.changed,
    failed: common.failed,
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className={`${buttonClass} w-full`}
      >
        {labels.open}
      </button>
      <Sheet
        open={open}
        title={fill(labels.title, { amount })}
        onClose={() => setOpen(false)}
        busy={busy}
      >
        <form onSubmit={submit} noValidate className="space-y-4">
          <MethodSegmented<Method>
            label={labels.method}
            value={method}
            onChange={setMethod}
            options={(["cash", "upi", "bank"] as const).map((m) => ({
              value: m,
              label: labels[m],
            }))}
          />
          {method === "cash" ? null : (
            <Field id="pay-reference" label={labels.reference}>
              <input
                id="pay-reference"
                value={reference}
                maxLength={100}
                onChange={(e) => setReference(e.target.value)}
                className={inputClass}
              />
            </Field>
          )}
          <Field id="paid-out-on" label={labels.date}>
            <input
              id="paid-out-on"
              type="date"
              min={earliest}
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputClass}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-body text-bad">
              {message[error]}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {busy ? common.working : labels.submit}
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
