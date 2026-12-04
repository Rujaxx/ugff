"use client";

import { Loader2, Minus, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { formatRupees, parseRupees } from "@/lib/money";
import type en from "@/messages/en/loans.json";

const stepButton =
  "inline-flex size-12 items-center justify-center rounded-card border border-line disabled:opacity-40";

export function RequestForm({
  labels,
  maxAmountPaise,
  maxCount,
}: {
  labels: (typeof en)["new"];
  maxAmountPaise: number | null;
  /** The most the stepper goes to. */
  maxCount: number;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [count, setCount] = useState(Math.min(6, maxCount));
  const [errors, setErrors] = useState<{ amount?: string; purpose?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const paise = parseRupees(amount);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const found: typeof errors = {};
    if (paise === null || paise <= 0) found.amount = labels.errAmount;
    else if (maxAmountPaise !== null && paise > maxAmountPaise) found.amount = labels.errTooLarge;
    if (purpose.trim() === "") found.purpose = labels.errPurpose;
    setErrors(found);
    if (found.amount || found.purpose) return;

    setBusy(true);
    try {
      const response = await fetch("/api/loans", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestedPaise: paise,
          purpose: purpose.trim(),
          installmentsRequested: count,
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        data?: { loan: { id: string } };
        error?: { code?: string };
      } | null;
      if (response.ok && json?.data) {
        router.push(`/loans/${json.data.loan.id}?requested=1`);
        router.refresh();
        return;
      }
      const code = json?.error?.code;
      setErrors({
        form:
          code === "loan_active_exists"
            ? labels.errActive
            : code === "limit_exceeded"
              ? labels.errTooLarge
              : labels.errFailed,
      });
      setBusy(false);
    } catch {
      setErrors({ form: labels.errFailed });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <AmountField
        id="amount"
        label={labels.amount}
        value={amount}
        onChange={setAmount}
        error={errors.amount}
        hint={
          maxAmountPaise === null
            ? undefined
            : fill(labels.maxAmount, { amount: formatRupees(maxAmountPaise) })
        }
      />
      <Field id="purpose" label={labels.purpose} error={errors.purpose}>
        <textarea
          id="purpose"
          rows={3}
          maxLength={200}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          aria-invalid={errors.purpose ? true : undefined}
          className={`${inputClass} py-2`}
        />
      </Field>
      <fieldset className="space-y-1.5">
        <legend className="text-body font-medium">{labels.count}</legend>
        <div className="flex items-center gap-4">
          <button
            type="button"
            aria-label={labels.fewer}
            disabled={count <= 1}
            onClick={() => setCount(count - 1)}
            className={stepButton}
          >
            <Minus size={20} aria-hidden="true" />
          </button>
          <output className="w-8 text-center font-serif text-title" data-testid="installments">
            {count}
          </output>
          <button
            type="button"
            aria-label={labels.more}
            disabled={count >= maxCount}
            onClick={() => setCount(count + 1)}
            className={stepButton}
          >
            <Plus size={20} aria-hidden="true" />
          </button>
        </div>
        <p className="text-meta text-ink-muted">
          {[
            paise ? fill(labels.perMonth, { amount: formatRupees(Math.ceil(paise / count)) }) : "",
            fill(labels.maxCount, { count: maxCount }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </fieldset>
      {errors.form ? (
        <p role="alert" className="text-body text-bad">
          {errors.form}
        </p>
      ) : null}
      <div className="sticky bottom-16 bg-page pt-2 md:bottom-0">
        <button
          type="submit"
          disabled={busy}
          className={`${buttonClass} w-full disabled:opacity-60`}
        >
          {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
          {busy ? labels.working : labels.submit}
        </button>
      </div>
    </form>
  );
}
