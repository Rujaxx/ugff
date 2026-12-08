"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { parseRupees } from "@/lib/money";
import type en from "@/messages/en/investments.json";

type T = typeof en;
const outline = "min-h-12 w-full rounded-card border border-line text-body";

/** One sheet that sends one JSON body and refreshes the screen when it is accepted. */
function useSheet(url: string) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(payload: unknown, messages: { funds?: string; failed: string }) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.ok || response.status === 202) {
        setOpen(false);
        router.refresh();
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      setError(
        body?.error?.code === "insufficient_funds" && messages.funds
          ? messages.funds
          : messages.failed,
      );
    } catch {
      setError(messages.failed);
    } finally {
      setBusy(false);
    }
  }
  return { open, setOpen, busy, error, setError, send };
}

function Actions({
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
}): ReactNode {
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

/** Chairman and Vice Chairman: record a new investment (pays the money out). */
export function NewInvestment({
  today,
  kinds,
  labels,
  open: openLabel,
}: {
  today: string;
  kinds: Record<string, string>;
  labels: T["form"];
  open: string;
}) {
  const s = useSheet("/api/investments");
  const [kind, setKind] = useState("fixed_deposit");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState<"cash" | "bank">("cash");
  const [investedOn, setInvestedOn] = useState(today);
  const [maturesOn, setMaturesOn] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const paise = parseRupees(amount);
    if (!name.trim()) return s.setError(labels.errName);
    if (paise === null || paise <= 0) return s.setError(labels.errAmount);
    if (!investedOn) return s.setError(labels.errDate);
    void s.send(
      {
        kind,
        name: name.trim(),
        amountPaise: paise,
        account,
        investedOn,
        ...(maturesOn ? { maturesOn } : {}),
      },
      { funds: labels.errFunds, failed: labels.errFailed },
    );
  }

  return (
    <>
      <button
        type="button"
        data-testid="invest-open"
        onClick={() => s.setOpen(true)}
        className={`${buttonClass} w-full`}
      >
        {openLabel}
      </button>
      <Sheet open={s.open} title={labels.title} onClose={() => s.setOpen(false)} busy={s.busy}>
        <form onSubmit={submit} noValidate className="space-y-4">
          <Field id="inv-kind" label={labels.kind}>
            <select
              id="inv-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              className={inputClass}
            >
              {Object.entries(kinds).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field id="inv-name" label={labels.name}>
            <input
              id="inv-name"
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
            />
          </Field>
          <AmountField id="inv-amount" label={labels.amount} value={amount} onChange={setAmount} />
          <MethodSegmented
            label={labels.account}
            value={account}
            onChange={setAccount}
            options={[
              { value: "cash", label: labels.cash },
              { value: "bank", label: labels.bank },
            ]}
          />
          <Field id="inv-date" label={labels.investedOn}>
            <input
              id="inv-date"
              type="date"
              max={today}
              value={investedOn}
              onChange={(e) => setInvestedOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field id="inv-matures" label={labels.maturesOn}>
            <input
              id="inv-matures"
              type="date"
              min={investedOn}
              value={maturesOn}
              onChange={(e) => setMaturesOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Actions
            busy={s.busy}
            error={s.error}
            save={labels.save}
            working={labels.working}
            cancel={labels.cancel}
            onCancel={() => s.setOpen(false)}
          />
        </form>
      </Sheet>
    </>
  );
}

/** Note the value, record a return, close: the three things the Chairman does to an investment. */
export function InvestmentActions({
  id,
  today,
  closed,
  labels,
}: {
  id: string;
  today: string;
  closed: boolean;
  labels: T["detail"] & { cash: string; bank: string };
}) {
  const value = useSheet(`/api/investments/${id}/value`);
  const back = useSheet(`/api/investments/${id}/return`);
  const close = useSheet(`/api/investments/${id}/close`);
  const [worth, setWorth] = useState("");
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [account, setAccount] = useState<"cash" | "bank">("bank");
  const [receivedOn, setReceivedOn] = useState(today);
  const failed = { failed: labels.errFailed };

  function saveValue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const paise = parseRupees(worth);
    if (paise === null || paise < 0) return value.setError(labels.errAmount);
    void value.send({ valuePaise: paise, ...(note.trim() ? { note: note.trim() } : {}) }, failed);
  }
  function saveReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const paise = parseRupees(amount);
    if (paise === null || paise <= 0) return back.setError(labels.errAmount);
    if (!receivedOn) return back.setError(labels.errDate);
    void back.send({ amountPaise: paise, account, receivedOn }, failed);
  }
  function confirmClose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void close.send({}, failed);
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        data-testid="inv-value"
        onClick={() => value.setOpen(true)}
        className={outline}
      >
        {labels.setValue}
      </button>
      <button
        type="button"
        data-testid="inv-return"
        onClick={() => back.setOpen(true)}
        className={outline}
      >
        {labels.recordReturn}
      </button>
      {closed ? null : (
        <button
          type="button"
          data-testid="inv-close"
          onClick={() => close.setOpen(true)}
          className={`${outline} text-bad`}
        >
          {labels.close}
        </button>
      )}

      <Sheet
        open={value.open}
        title={labels.valueTitle}
        onClose={() => value.setOpen(false)}
        busy={value.busy}
      >
        <form onSubmit={saveValue} noValidate className="space-y-4">
          <AmountField id="inv-worth" label={labels.valueLabel} value={worth} onChange={setWorth} />
          <Field id="inv-note" label={labels.noteLabel}>
            <input
              id="inv-note"
              value={note}
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Actions
            busy={value.busy}
            error={value.error}
            save={labels.saveValue}
            working={labels.working}
            cancel={labels.cancel}
            onCancel={() => value.setOpen(false)}
          />
        </form>
      </Sheet>

      <Sheet
        open={back.open}
        title={labels.returnTitle}
        onClose={() => back.setOpen(false)}
        busy={back.busy}
      >
        <form onSubmit={saveReturn} noValidate className="space-y-4">
          <AmountField
            id="inv-back"
            label={labels.returnAmount}
            value={amount}
            onChange={setAmount}
          />
          <MethodSegmented
            label={labels.returnTo}
            value={account}
            onChange={setAccount}
            options={[
              { value: "cash", label: labels.cash },
              { value: "bank", label: labels.bank },
            ]}
          />
          <Field id="inv-received" label={labels.receivedOn}>
            <input
              id="inv-received"
              type="date"
              max={today}
              value={receivedOn}
              onChange={(e) => setReceivedOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Actions
            busy={back.busy}
            error={back.error}
            save={labels.saveReturn}
            working={labels.working}
            cancel={labels.cancel}
            onCancel={() => back.setOpen(false)}
          />
        </form>
      </Sheet>

      <Sheet
        open={close.open}
        title={labels.closeTitle}
        onClose={() => close.setOpen(false)}
        busy={close.busy}
      >
        <form onSubmit={confirmClose} noValidate className="space-y-4">
          <p className="text-body text-ink-muted">{labels.closeBody}</p>
          <Actions
            busy={close.busy}
            error={close.error}
            save={labels.confirmClose}
            working={labels.working}
            cancel={labels.cancel}
            onCancel={() => close.setOpen(false)}
          />
        </form>
      </Sheet>
    </div>
  );
}
