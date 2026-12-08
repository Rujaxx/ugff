"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { parseRupees } from "@/lib/money";

export interface AdjustLabels {
  open: string;
  title: string;
  add: string;
  deduct: string;
  direction: string;
  amount: string;
  account: string;
  cash: string;
  bank: string;
  reason: string;
  save: string;
  cancel: string;
  working: string;
  errAmount: string;
  errReason: string;
  errFunds: string;
  errFailed: string;
}

/** Chairman and Vice Chairman: add to or deduct from a member's account, with a reason. */
export function AccountAdjust({ memberId, labels }: { memberId: string; labels: AdjustLabels }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState<"cash" | "bank">("cash");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const paise = parseRupees(amount);
    if (paise === null || paise <= 0) return setError(labels.errAmount);
    if (!reason.trim()) return setError(labels.errReason);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/members/${memberId}/adjustments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ direction, amountPaise: paise, account, reason: reason.trim() }),
      });
      if (response.ok) {
        setOpen(false);
        setAmount("");
        setReason("");
        router.refresh();
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      setError(body?.error?.code === "insufficient_funds" ? labels.errFunds : labels.errFailed);
    } catch {
      setError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        data-testid="adjust-open"
        onClick={() => setOpen(true)}
        className="min-h-12 w-full rounded-card border border-line text-body"
      >
        {labels.open}
      </button>
      <Sheet open={open} title={labels.title} onClose={() => setOpen(false)} busy={busy}>
        <form onSubmit={submit} noValidate className="space-y-4">
          <MethodSegmented
            label={labels.direction}
            value={direction}
            onChange={setDirection}
            options={[
              { value: "credit", label: labels.add },
              { value: "debit", label: labels.deduct },
            ]}
          />
          <AmountField
            id="adjust-amount"
            label={labels.amount}
            value={amount}
            onChange={setAmount}
          />
          <MethodSegmented
            label={labels.account}
            value={account}
            onChange={setAccount}
            options={[
              { value: "cash", label: labels.cash },
              { value: "bank", label: labels.bank },
            ]}
          />
          <Field id="adjust-reason" label={labels.reason}>
            <textarea
              id="adjust-reason"
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-body text-bad">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {busy ? labels.working : labels.save}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className="min-h-12 w-full rounded-card border border-line text-body"
          >
            {labels.cancel}
          </button>
        </form>
      </Sheet>
    </>
  );
}
