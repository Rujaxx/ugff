"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import type en from "@/messages/en/expenses.json";

const secondary =
  "inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body disabled:opacity-40";

type Choice = "approve" | "reject";

/** S17, for the approver of a waiting expense: approve it within the balance, or reject it. */
export function Decision({
  expenseId,
  name,
  amount,
  balance,
  overBalance,
  labels,
  common,
}: {
  expenseId: string;
  name: string;
  /** Formatted, as is `balance`. */
  amount: string;
  balance: string;
  overBalance: boolean;
  labels: (typeof en)["decide"];
  common: (typeof en)["actions"];
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Choice | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function show(choice: Choice) {
    setError(null);
    setNote("");
    setOpen(choice);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !open) return;
    if (open === "reject" && !note.trim()) return setError(labels.errNote);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/expenses/${expenseId}/decision`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: open, note: note.trim() || undefined }),
      });
      if (response.ok) {
        setOpen(null);
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = json?.error?.code;
      setError(
        code === "insufficient_funds"
          ? labels.errFunds
          : code === "wrong_state"
            ? common.changed
            : common.failed,
      );
      router.refresh();
    } catch {
      setError(common.failed);
    } finally {
      setBusy(false);
    }
  }

  const values = { amount, name };
  const approving = open === "approve";

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => show("approve")} className={`${buttonClass} w-full`}>
        {labels.open}
      </button>
      <button type="button" onClick={() => show("reject")} className={secondary}>
        {labels.reject}
      </button>

      <Sheet
        open={open !== null}
        title={fill(approving ? labels.title : labels.rejectTitle, values)}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        <form onSubmit={submit} noValidate className="space-y-3">
          {approving ? (
            <>
              <p className="text-body">{fill(labels.balance, { amount: balance })}</p>
              {overBalance ? (
                <p role="alert" className="text-body text-bad">
                  {labels.overBalance}
                </p>
              ) : null}
            </>
          ) : null}
          <Field id="decision-note" label={approving ? labels.note : labels.rejectReason}>
            <textarea
              id="decision-note"
              rows={3}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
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
            disabled={busy || (approving && overBalance)}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {approving ? fill(labels.submit, values) : labels.rejectSubmit}
          </button>
          <button type="button" onClick={() => setOpen(null)} disabled={busy} className={secondary}>
            {common.cancel}
          </button>
        </form>
      </Sheet>
    </div>
  );
}
