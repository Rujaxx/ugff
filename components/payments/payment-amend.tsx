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

type Method = "cash" | "upi" | "bank";

export interface AmendLabels {
  edit: string;
  remove: string;
  editTitle: string;
  removeTitle: string;
  removeBody: string;
  amount: string;
  method: string;
  reference: string;
  paidOn: string;
  reason: string;
  save: string;
  confirmRemove: string;
  cancel: string;
  working: string;
  errAmount: string;
  errReference: string;
  errReason: string;
  errFailed: string;
  methods: Record<Method, string>;
}

const plain = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

/** Chairman and Vice Chairman: edit or adjust a confirmed payment, or delete it. History stays. */
export function PaymentAmend({
  id,
  current,
  today,
  labels,
}: {
  id: string;
  current: { amountPaise: number; method: Method; reference: string | null; paidOn: string };
  /** YYYY-MM-DD in IST. */
  today: string;
  labels: AmendLabels;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"edit" | "remove" | null>(null);
  const [amount, setAmount] = useState(plain(current.amountPaise));
  const [method, setMethod] = useState<Method>(current.method);
  const [reference, setReference] = useState(current.reference ?? "");
  const [paidOn, setPaidOn] = useState(current.paidOn);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(path: "amend" | "delete", payload: unknown) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/payments/${id}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.ok) {
        setOpen(null);
        setReason("");
        router.refresh();
        return;
      }
      setError(labels.errFailed);
    } catch {
      setError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const paise = parseRupees(amount);
    if (paise === null || paise <= 0) return setError(labels.errAmount);
    if (method !== "cash" && !reference.trim()) return setError(labels.errReference);
    if (!reason.trim()) return setError(labels.errReason);
    void send("amend", {
      ...(paise !== current.amountPaise ? { amountPaise: paise } : {}),
      ...(method !== current.method ? { method } : {}),
      ...(method !== "cash" && reference.trim() !== (current.reference ?? "")
        ? { reference: reference.trim() }
        : {}),
      ...(paidOn !== current.paidOn ? { paidOn } : {}),
      reason: reason.trim(),
    });
  }

  function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!reason.trim()) return setError(labels.errReason);
    void send("delete", { reason: reason.trim() });
  }

  const reasonField = (
    <Field id="amend-reason" label={labels.reason}>
      <textarea
        id="amend-reason"
        rows={2}
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className={`${inputClass} py-2`}
      />
    </Field>
  );
  const close = () => {
    setOpen(null);
    setError(null);
  };

  return (
    <>
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="payment-edit"
          onClick={() => setOpen("edit")}
          className="min-h-12 flex-1 rounded-card border border-line text-body"
        >
          {labels.edit}
        </button>
        <button
          type="button"
          data-testid="payment-delete"
          onClick={() => setOpen("remove")}
          className="min-h-12 flex-1 rounded-card border border-line text-body text-bad"
        >
          {labels.remove}
        </button>
      </div>

      <Sheet open={open === "edit"} title={labels.editTitle} onClose={close} busy={busy}>
        <form onSubmit={save} noValidate className="space-y-4">
          <AmountField
            id="amend-amount"
            label={labels.amount}
            value={amount}
            onChange={setAmount}
          />
          <MethodSegmented
            label={labels.method}
            value={method}
            onChange={setMethod}
            options={(["cash", "upi", "bank"] as const).map((m) => ({
              value: m,
              label: labels.methods[m],
            }))}
          />
          {method !== "cash" ? (
            <Field id="amend-reference" label={labels.reference}>
              <input
                id="amend-reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className={inputClass}
              />
            </Field>
          ) : null}
          <Field id="amend-paid-on" label={labels.paidOn}>
            <input
              id="amend-paid-on"
              type="date"
              max={today}
              value={paidOn}
              onChange={(e) => setPaidOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          {reasonField}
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
            onClick={close}
            disabled={busy}
            className="min-h-12 w-full rounded-card border border-line text-body"
          >
            {labels.cancel}
          </button>
        </form>
      </Sheet>

      <Sheet open={open === "remove"} title={labels.removeTitle} onClose={close} busy={busy}>
        <form onSubmit={remove} noValidate className="space-y-4">
          <p className="text-body text-ink-muted">{labels.removeBody}</p>
          {reasonField}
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
            {busy ? labels.working : labels.confirmRemove}
          </button>
          <button
            type="button"
            onClick={close}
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
