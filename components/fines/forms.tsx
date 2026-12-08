"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { MemberPicker } from "@/components/ui/member-picker";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { parseRupees } from "@/lib/money";
import type en from "@/messages/en/fines.json";

type T = typeof en;
const outline = "min-h-12 w-full rounded-card border border-line text-body";

async function post(url: string, payload: unknown): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    return response.ok || response.status === 202;
  } catch {
    return false;
  }
}

function Buttons({
  busy,
  error,
  save,
  working,
  cancel,
  onCancel,
}: {
  busy: boolean;
  error: string | null;
  save: string;
  working: string;
  cancel: string;
  onCancel: () => void;
}) {
  return (
    <>
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full disabled:opacity-60`}>
        {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
        {busy ? working : save}
      </button>
      <button type="button" onClick={onCancel} disabled={busy} className={outline}>
        {cancel}
      </button>
    </>
  );
}

/** Chairman and Vice Chairman: fine a member. */
export function NewFine({
  today,
  members,
  labels,
  open: openLabel,
}: {
  today: string;
  members: { id: string; name: string }[];
  labels: T["form"];
  open: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const paise = parseRupees(amount);
    if (!memberId) return setError(labels.errMember);
    if (!reason.trim()) return setError(labels.errReason);
    if (paise === null || paise <= 0) return setError(labels.errAmount);
    if (!dueOn) return setError(labels.errDate);
    setBusy(true);
    setError(null);
    const ok = await post("/api/fines", {
      memberId,
      reason: reason.trim(),
      amountPaise: paise,
      dueOn,
    });
    setBusy(false);
    if (!ok) return setError(labels.errFailed);
    setOpen(false);
    setMemberId(null);
    setReason("");
    setAmount("");
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        data-testid="fine-new"
        onClick={() => setOpen(true)}
        className={`${buttonClass} w-full`}
      >
        {openLabel}
      </button>
      <Sheet open={open} title={labels.title} onClose={() => setOpen(false)} busy={busy}>
        <form onSubmit={submit} noValidate className="space-y-4">
          <MemberPicker
            id="fine-member"
            label={labels.member}
            searchLabel={labels.search}
            emptyLabel={labels.noMember}
            members={members}
            value={memberId}
            onChange={setMemberId}
          />
          <Field id="fine-reason" label={labels.reason}>
            <input
              id="fine-reason"
              value={reason}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              className={inputClass}
            />
          </Field>
          <AmountField id="fine-amount" label={labels.amount} value={amount} onChange={setAmount} />
          <Field id="fine-due" label={labels.dueOn}>
            <input
              id="fine-due"
              type="date"
              min={today}
              value={dueOn}
              onChange={(e) => setDueOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Buttons
            busy={busy}
            error={error}
            save={labels.save}
            working={labels.working}
            cancel={labels.cancel}
            onCancel={() => setOpen(false)}
          />
        </form>
      </Sheet>
    </>
  );
}

/** Record the payment of a fine (staff) or waive it (Chairman and Vice Chairman). */
export function FineActions({
  id,
  today,
  canWaive,
  labels,
}: {
  id: string;
  today: string;
  canWaive: boolean;
  labels: T["detail"];
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"pay" | "waive" | null>(null);
  const [method, setMethod] = useState<"cash" | "upi" | "bank">("cash");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(path: string, payload: unknown) {
    setBusy(true);
    setError(null);
    const ok = await post(`/api/fines/${id}/${path}`, payload);
    setBusy(false);
    if (!ok) return setError(labels.errFailed);
    setOpen(null);
    router.refresh();
  }
  function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (method !== "cash" && !reference.trim()) return setError(labels.errReference);
    if (!paidOn) return setError(labels.errDate);
    void send("payments", {
      method,
      paidOn,
      ...(method !== "cash" ? { reference: reference.trim() } : {}),
    });
  }
  function waive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!reason.trim()) return setError(labels.errReason);
    void send("waive", { reason: reason.trim() });
  }
  const close = () => {
    setOpen(null);
    setError(null);
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        data-testid="fine-pay"
        onClick={() => setOpen("pay")}
        className={`${buttonClass} w-full`}
      >
        {labels.pay}
      </button>
      {canWaive ? (
        <button
          type="button"
          data-testid="fine-waive"
          onClick={() => setOpen("waive")}
          className={outline}
        >
          {labels.waive}
        </button>
      ) : null}

      <Sheet open={open === "pay"} title={labels.payTitle} onClose={close} busy={busy}>
        <form onSubmit={pay} noValidate className="space-y-4">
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
            <Field id="fine-ref" label={labels.referenceLabel}>
              <input
                id="fine-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className={inputClass}
              />
            </Field>
          ) : null}
          <Field id="fine-paid-on" label={labels.paidOn}>
            <input
              id="fine-paid-on"
              type="date"
              max={today}
              value={paidOn}
              onChange={(e) => setPaidOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Buttons
            busy={busy}
            error={error}
            save={labels.savePay}
            working={labels.working}
            cancel={labels.cancel}
            onCancel={close}
          />
        </form>
      </Sheet>

      <Sheet open={open === "waive"} title={labels.waiveTitle} onClose={close} busy={busy}>
        <form onSubmit={waive} noValidate className="space-y-4">
          <Field id="fine-waive-reason" label={labels.waiveReason}>
            <textarea
              id="fine-waive-reason"
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          <Buttons
            busy={busy}
            error={error}
            save={labels.confirmWaive}
            working={labels.working}
            cancel={labels.cancel}
            onCancel={close}
          />
        </form>
      </Sheet>
    </div>
  );
}
