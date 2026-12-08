"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";

interface Labels {
  approve: string;
  reject: string;
  working: string;
  approveTitle: string;
  approveBody: string;
  rejectTitle: string;
  rejectNote: string;
  rejectYes: string;
  rejectNo: string;
  failed: string;
}

/** The Chairman approves or rejects one held change. */
export function ChangeActions({ id, labels }: { id: string; labels: Labels }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: "approve" | "reject") {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/changes/${id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "reject" ? { note: note || undefined } : {}),
      });
      if (response.ok) {
        setDialog(null);
        router.refresh();
      } else {
        setError(labels.failed);
        router.refresh();
      }
    } catch {
      setError(labels.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setDialog("approve")}
          className={`${buttonClass} flex-1`}
        >
          {labels.approve}
        </button>
        <button
          type="button"
          onClick={() => setDialog("reject")}
          className="min-h-12 flex-1 rounded-card border border-line text-body"
        >
          {labels.reject}
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
      <ConfirmSheet
        open={dialog === "approve"}
        title={labels.approveTitle}
        body={labels.approveBody}
        confirmLabel={labels.approve}
        cancelLabel={labels.rejectNo}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => send("approve")}
        onCancel={() => setDialog(null)}
      />
      <Sheet
        open={dialog === "reject"}
        title={labels.rejectTitle}
        onClose={() => setDialog(null)}
        busy={busy}
      >
        <div className="space-y-4">
          <Field id={`reject-note-${id}`} label={labels.rejectNote}>
            <textarea
              id={`reject-note-${id}`}
              rows={3}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          <button
            type="button"
            onClick={() => send("reject")}
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {busy ? labels.working : labels.rejectYes}
          </button>
          <button
            type="button"
            onClick={() => setDialog(null)}
            disabled={busy}
            className="min-h-12 w-full rounded-card border border-line text-body"
          >
            {labels.rejectNo}
          </button>
        </div>
      </Sheet>
    </div>
  );
}
