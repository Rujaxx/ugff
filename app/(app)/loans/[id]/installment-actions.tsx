"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { dmy } from "@/lib/format";
import { fill } from "@/lib/fill";
import type en from "@/messages/en/loans.json";

/** S16: the Chairman or Vice Chairman moves an unpaid installment, or skips it to the end. */
export function InstallmentActions({
  loanId,
  seq,
  dueDate,
  today,
  isLast,
  labels,
  common,
}: {
  loanId: string;
  seq: number;
  dueDate: string;
  today: string;
  isLast: boolean;
  labels: (typeof en)["schedule"];
  common: (typeof en)["actions"];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"move" | "skip" | null>(null);
  const [toDate, setToDate] = useState("");
  const [shift, setShift] = useState(true);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(next: "move" | "skip") {
    setToDate("");
    setShift(true);
    setReason("");
    setError(null);
    setMode(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !mode) return;
    if (mode === "move" && (!toDate || toDate < today || toDate === dueDate)) {
      return setError(labels.errDate);
    }
    if (!reason.trim()) return setError(labels.errReason);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/loans/${loanId}/installments/${seq}/${mode === "move" ? "reschedule" : "skip"}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            mode === "move"
              ? { toDate, reason: reason.trim(), shiftFollowing: shift }
              : { reason: reason.trim() },
          ),
        },
      );
      if (response.ok) {
        setMode(null);
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = json?.error?.code;
      setError(
        code === "invalid_input"
          ? labels.errDateOrder
          : code === "wrong_state"
            ? common.changed
            : common.failed,
      );
      if (code === "wrong_state") router.refresh();
    } catch {
      setError(common.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full gap-2">
      <button
        type="button"
        onClick={() => open("move")}
        className="min-h-11 flex-1 rounded-card border border-line text-body"
      >
        {labels.change}
      </button>
      <button
        type="button"
        onClick={() => open("skip")}
        className="min-h-11 flex-1 rounded-card border border-line text-body"
      >
        {labels.skip}
      </button>
      <Sheet
        open={mode !== null}
        title={fill(mode === "skip" ? labels.skipTitle : labels.changeTitle, {
          date: dmy(dueDate),
        })}
        onClose={() => setMode(null)}
        busy={busy}
      >
        <form onSubmit={submit} noValidate className="space-y-4">
          {mode === "move" ? (
            <>
              <Field id={`to-${seq}`} label={labels.newDate}>
                <input
                  id={`to-${seq}`}
                  type="date"
                  min={today}
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className={inputClass}
                />
              </Field>
              {isLast ? null : (
                <label className="flex min-h-11 items-center gap-3 text-body">
                  <input
                    type="checkbox"
                    checked={shift}
                    onChange={(e) => setShift(e.target.checked)}
                    className="size-5"
                  />
                  {labels.shift}
                </label>
              )}
            </>
          ) : (
            <p className="text-body">{labels.skipBody}</p>
          )}
          <Field id={`why-${seq}`} label={labels.reason}>
            <input
              id={`why-${seq}`}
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
            {busy ? common.working : mode === "skip" ? labels.skipSubmit : labels.changeSubmit}
          </button>
          <button
            type="button"
            onClick={() => setMode(null)}
            disabled={busy}
            className="min-h-12 w-full rounded-card border border-line text-body"
          >
            {common.cancel}
          </button>
        </form>
      </Sheet>
    </div>
  );
}
