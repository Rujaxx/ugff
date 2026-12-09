"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { formatRupees } from "@/lib/money";
import type en from "@/messages/en/loans.json";

const secondary = "min-h-12 w-full rounded-card border border-line text-body";

/** S16: for a loan being repaid, the leaders re-split what is left, or settle it from the member's balance. */
export function MoneyActions({
  loanId,
  borrower,
  owedPaise,
  memberBalancePaise,
  maxCount,
  today,
  labels,
  settle,
  common,
}: {
  loanId: string;
  borrower: string;
  owedPaise: number;
  memberBalancePaise: number;
  maxCount: number;
  today: string;
  labels: (typeof en)["restructure"];
  settle: (typeof en)["settle"];
  common: (typeof en)["actions"];
}) {
  const router = useRouter();
  const [sheet, setSheet] = useState<"restructure" | "settle" | null>(null);
  const [count, setCount] = useState("");
  const [first, setFirst] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const short = memberBalancePaise < owedPaise;

  function open(next: "restructure" | "settle") {
    setCount("");
    setFirst("");
    setReason("");
    setError(null);
    setSheet(next);
  }

  async function send(url: string, body?: unknown) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.ok) {
        setSheet(null);
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = json?.error?.code;
      setError(
        code === "insufficient_funds"
          ? settle.errShort
          : code === "invalid_input" || code === "limit_exceeded"
            ? labels.errCount
            : code === "wrong_state"
              ? settle.errWaiting
              : common.failed,
      );
      if (code === "wrong_state") router.refresh();
      if (sheet === "settle") setSheet(null);
    } catch {
      setError(common.failed);
    } finally {
      setBusy(false);
    }
  }

  function restructure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1 || n > maxCount) return setError(labels.errCount);
    if (!first || first < today) return setError(labels.errDate);
    if (!reason.trim()) return setError(labels.errReason);
    void send(`/api/loans/${loanId}/restructure`, {
      installments: n,
      firstDueOn: first,
      reason: reason.trim(),
    });
  }

  return (
    <div className="space-y-2" data-testid="money-actions">
      {sheet !== "restructure" && error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
      <button type="button" onClick={() => open("restructure")} className={secondary}>
        {labels.open}
      </button>
      <button type="button" onClick={() => open("settle")} className={secondary}>
        {settle.open}
      </button>
      <Sheet
        open={sheet === "restructure"}
        title={labels.title}
        onClose={() => setSheet(null)}
        busy={busy}
      >
        <form onSubmit={restructure} noValidate className="space-y-4">
          <p className="text-body">{fill(labels.body, { amount: formatRupees(owedPaise) })}</p>
          <Field id="re-count" label={labels.count}>
            <input
              id="re-count"
              inputMode="numeric"
              value={count}
              onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))}
              className={inputClass}
            />
          </Field>
          <Field id="re-first" label={labels.first}>
            <input
              id="re-first"
              type="date"
              min={today}
              value={first}
              onChange={(e) => setFirst(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field id="re-why" label={labels.reason}>
            <input
              id="re-why"
              value={reason}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              className={inputClass}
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
            {busy ? common.working : labels.submit}
          </button>
          <button
            type="button"
            onClick={() => setSheet(null)}
            disabled={busy}
            className={secondary}
          >
            {common.cancel}
          </button>
        </form>
      </Sheet>
      <ConfirmSheet
        open={sheet === "settle"}
        title={fill(settle.title, { name: borrower })}
        body={
          short
            ? fill(settle.short, { amount: formatRupees(owedPaise - memberBalancePaise) })
            : fill(settle.body, {
                owed: formatRupees(owedPaise),
                balance: formatRupees(memberBalancePaise),
              })
        }
        confirmLabel={settle.confirm}
        cancelLabel={common.cancel}
        busyLabel={common.working}
        busy={busy}
        onConfirm={() => (short ? setSheet(null) : void send(`/api/loans/${loanId}/settle`))}
        onCancel={() => setSheet(null)}
      />
    </div>
  );
}
