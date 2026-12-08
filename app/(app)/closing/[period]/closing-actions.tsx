"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AmountField } from "@/components/ui/amount-field";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { parseRupees } from "@/lib/money";
import type en from "@/messages/en/closing.json";

const rupees = (paise: number | null) => (paise === null ? "" : String(paise / 100));

/** Count and save, send for confirmation, confirm and close. Which of these shows depends on the state and who is looking. */
export function ClosingActions({
  period,
  month,
  role,
  memberId,
  status,
  preparedById,
  submittedById,
  counted,
  needsNote,
  labels,
}: {
  period: string;
  month: string;
  role: string;
  memberId: string;
  status: "none" | "draft" | "submitted" | "closed";
  preparedById: string | null;
  submittedById: string | null;
  counted: { cash: number | null; bank: number | null; note: string | null };
  needsNote: boolean;
  labels: typeof en;
}) {
  const router = useRouter();
  const [cash, setCash] = useState(rupees(counted.cash));
  const [bank, setBank] = useState(rupees(counted.bank));
  const [note, setNote] = useState(counted.note ?? "");
  const [busy, setBusy] = useState<"save" | "submit" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(status === "none");

  const isDecider = role === "chairman" || role === "vice_chairman";
  const prepared = preparedById === memberId || submittedById === memberId;

  async function call(step: "save" | "submit" | "confirm", body?: unknown) {
    setBusy(step);
    setError(null);
    try {
      const url = step === "save" ? `/api/closing/${period}` : `/api/closing/${period}/${step}`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.ok) {
        setAsking(false);
        setEditing(false);
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string; field?: string };
      } | null;
      const code = json?.error?.code;
      setError(
        code === "invalid_input" && json?.error?.field === "note"
          ? labels.needNote
          : code === "wrong_state"
            ? step === "confirm"
              ? labels.confirm.changed
              : labels.errors.wrong
            : labels.errors.failed,
      );
      setAsking(false);
      router.refresh();
    } catch {
      setError(labels.errors.failed);
      setAsking(false);
    } finally {
      setBusy(null);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cashPaise = parseRupees(cash);
    const bankPaise = parseRupees(bank);
    if (cashPaise === null || bankPaise === null) return setError(labels.errors.amount);
    void call("save", { countedCashPaise: cashPaise, countedBankPaise: bankPaise, note });
  }

  const spinner = (step: string) =>
    busy === step ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null;

  return (
    <section className="space-y-3 print:hidden" data-testid="closing-actions">
      {editing ? (
        <form onSubmit={save} noValidate className="space-y-3">
          <h2 className="font-serif text-lead">{labels.count.title}</h2>
          <AmountField
            id="counted-cash"
            label={labels.count.cash}
            value={cash}
            onChange={setCash}
          />
          <AmountField
            id="counted-bank"
            label={labels.count.bank}
            value={bank}
            onChange={setBank}
          />
          <Field id="counted-note" label={labels.count.note}>
            <textarea
              id="counted-note"
              rows={3}
              maxLength={500}
              value={note}
              placeholder={labels.count.notePlaceholder}
              onChange={(e) => setNote(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          <button
            type="submit"
            disabled={busy !== null}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {spinner("save")}
            {busy === "save" ? labels.count.saving : labels.count.save}
          </button>
        </form>
      ) : (
        <>
          {status === "draft" ? (
            <>
              {needsNote && !note.trim() ? (
                <p className="text-body text-warn">{labels.needNote}</p>
              ) : null}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => call("submit")}
                className={`${buttonClass} w-full disabled:opacity-60`}
              >
                {spinner("submit")}
                {busy === "submit" ? labels.submitting : labels.submit}
              </button>
            </>
          ) : null}
          {status === "submitted" ? (
            isDecider && !prepared ? (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => setAsking(true)}
                  className={`${buttonClass} w-full disabled:opacity-60`}
                >
                  {labels.confirm.button}
                </button>
                <ConfirmSheet
                  open={asking}
                  title={fill(labels.confirm.title, { month })}
                  body={fill(labels.confirm.body, { month })}
                  confirmLabel={labels.confirm.yes}
                  cancelLabel={labels.confirm.no}
                  busyLabel={labels.confirm.working}
                  busy={busy === "confirm"}
                  onConfirm={() => call("confirm")}
                  onCancel={() => setAsking(false)}
                />
              </>
            ) : (
              <p className="text-body text-ink-muted">
                {isDecider ? labels.confirm.own : labels.confirm.waiting}
              </p>
            )
          ) : null}
          {status !== "submitted" || !isDecider || prepared ? (
            status === "closed" ? null : (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="min-h-12 w-full rounded-card border border-line text-body"
              >
                {labels.count.editAgain}
              </button>
            )
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
    </section>
  );
}
