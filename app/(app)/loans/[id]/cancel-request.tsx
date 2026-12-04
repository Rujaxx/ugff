"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import type en from "@/messages/en/loans.json";

/** The borrower withdraws a request that is still waiting. */
export function CancelRequest({
  loanId,
  labels,
  body,
}: {
  loanId: string;
  labels: (typeof en)["actions"];
  /** The sheet text, with the amount already in it. */
  body: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/loans/${loanId}/cancel`, { method: "POST" });
      if (!response.ok) setError(response.status === 409 ? labels.changed : labels.failed);
      router.refresh();
    } catch {
      setError(labels.failed);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <div className="space-y-2">
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-12 w-full rounded-card border border-line text-body"
      >
        {labels.cancelRequest}
      </button>
      <ConfirmSheet
        open={open}
        title={labels.cancelTitle}
        body={body}
        confirmLabel={labels.cancelYes}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void send()}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}
