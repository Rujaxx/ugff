"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import type en from "@/messages/en/corrections.json";

const secondary =
  "inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body disabled:opacity-40";

/** S18, for the approver: reverse the entry, or turn the request down with a reason. */
export function Decision({
  correctionId,
  amount,
  what,
  labels,
}: {
  correctionId: string;
  /** Formatted. */
  amount: string;
  /** What is being reversed, e.g. "Payment · Asha". */
  what: string;
  labels: (typeof en)["decide"];
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: "approve" | "reject", body: unknown) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/corrections/${correctionId}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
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
          : code === "loan_active_exists"
            ? labels.errLoan
            : code === "wrong_state"
              ? labels.errChanged
              : labels.errFailed,
      );
      if (action === "approve") setOpen(null);
      router.refresh();
    } catch {
      setError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!note.trim()) return setError(labels.errNote);
    void send("reject", { reason: note.trim() });
  }

  function show(which: "approve" | "reject") {
    setError(null);
    setNote("");
    setOpen(which);
  }

  const alert = error ? (
    <p role="alert" className="text-body text-bad">
      {error}
    </p>
  ) : null;

  return (
    <div className="space-y-2">
      {open === "reject" ? null : alert}
      <button type="button" onClick={() => show("approve")} className={`${buttonClass} w-full`}>
        {labels.approve}
      </button>
      <button type="button" onClick={() => show("reject")} className={secondary}>
        {labels.reject}
      </button>

      <ConfirmSheet
        open={open === "approve"}
        title={fill(labels.confirmTitle, { amount })}
        body={fill(labels.confirmBody, { what })}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void send("approve", {})}
        onCancel={() => setOpen(null)}
      />

      <Sheet
        open={open === "reject"}
        title={labels.rejectTitle}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        <form onSubmit={reject} noValidate className="space-y-3">
          <Field id="reject-note" label={labels.rejectReason}>
            <textarea
              id="reject-note"
              rows={3}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          {alert}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {labels.rejectSubmit}
          </button>
          <button type="button" onClick={() => setOpen(null)} disabled={busy} className={secondary}>
            {labels.cancel}
          </button>
        </form>
      </Sheet>
    </div>
  );
}
