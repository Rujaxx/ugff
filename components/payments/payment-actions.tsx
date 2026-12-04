"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";

type Action = "confirm" | "dispute" | "verify" | "reject" | "clear-dispute";
/** The actions that ask for a few words before they are sent. */
type NoteAction = "dispute" | "reject" | "clear-dispute";

export interface ActionLabels {
  confirm: string;
  dispute: string;
  verify: string;
  reject: string;
  cancel: string;
  working: string;
  confirmTitle: string;
  confirmBody: string;
  verifyTitle: string;
  verifyBody: string;
  disputeTitle: string;
  disputeBody: string;
  disputeNote: string;
  disputeSubmit: string;
  rejectTitle: string;
  rejectBody: string;
  rejectReason: string;
  rejectSubmit: string;
  "clear-dispute": string;
  clearTitle: string;
  clearBody: string;
  clearNote: string;
  clearSubmit: string;
  errNote: string;
  errWrongState: string;
  errFailed: string;
}

const secondary =
  "inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body";

/**
 * The pinned buttons on S12 for what this viewer may do right now. Confirm and Verify go through
 * a confirm sheet that names the amount and the member; Dispute and Reject also need a note.
 */
export function PaymentActions({
  endpoint,
  actions,
  labels,
}: {
  /** The API path of the entry, e.g. `/api/payments/{id}`. */
  endpoint: string;
  /** Which of the four buttons to show, in order: the first is the primary one. */
  actions: Action[];
  labels: ActionLabels;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);

  function show(action: Action) {
    setError(null);
    setNote("");
    setNoteError(null);
    setOpen(action);
  }

  async function run(action: Action, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${endpoint}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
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
      setOpen(null);
      setError(code === "wrong_state" ? labels.errWrongState : labels.errFailed);
      if (code === "wrong_state") router.refresh();
    } catch {
      setOpen(null);
      setError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  function submitNote(event: FormEvent<HTMLFormElement>, action: NoteAction) {
    event.preventDefault();
    const text = note.trim();
    if (text.length === 0 || text.length > 300) {
      setNoteError(labels.errNote);
      return;
    }
    void run(action, action === "reject" ? { reason: text } : { note: text });
  }

  const noteTexts: Record<NoteAction, { body: string; field: string; submit: string }> = {
    dispute: { body: labels.disputeBody, field: labels.disputeNote, submit: labels.disputeSubmit },
    reject: { body: labels.rejectBody, field: labels.rejectReason, submit: labels.rejectSubmit },
    "clear-dispute": {
      body: labels.clearBody,
      field: labels.clearNote,
      submit: labels.clearSubmit,
    },
  };

  const noteForm = (action: NoteAction) => (
    <form onSubmit={(event) => submitNote(event, action)} className="space-y-3" noValidate>
      <p className="text-body text-ink-muted">{noteTexts[action].body}</p>
      <Field id={`${action}-note`} label={noteTexts[action].field} error={noteError}>
        <textarea
          id={`${action}-note`}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={300}
          rows={3}
          aria-invalid={noteError ? true : undefined}
          className={`${inputClass} py-2`}
        />
      </Field>
      <button type="submit" disabled={busy} className={`${buttonClass} w-full disabled:opacity-60`}>
        {busy ? (
          <>
            <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />
            {labels.working}
          </>
        ) : (
          noteTexts[action].submit
        )}
      </button>
      <button type="button" onClick={() => setOpen(null)} disabled={busy} className={secondary}>
        {labels.cancel}
      </button>
    </form>
  );

  return (
    <div className="space-y-2">
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
      {actions.map((action, index) => (
        <button
          key={action}
          type="button"
          onClick={() => show(action)}
          className={index === 0 ? `${buttonClass} w-full` : secondary}
        >
          {labels[action]}
        </button>
      ))}

      <ConfirmSheet
        open={open === "confirm"}
        title={labels.confirmTitle}
        body={labels.confirmBody}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void run("confirm")}
        onCancel={() => setOpen(null)}
      />
      <ConfirmSheet
        open={open === "verify"}
        title={labels.verifyTitle}
        body={labels.verifyBody}
        confirmLabel={labels.verify}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void run("verify")}
        onCancel={() => setOpen(null)}
      />
      <Sheet
        open={open === "dispute"}
        title={labels.disputeTitle}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        {noteForm("dispute")}
      </Sheet>
      <Sheet
        open={open === "reject"}
        title={labels.rejectTitle}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        {noteForm("reject")}
      </Sheet>
      <Sheet
        open={open === "clear-dispute"}
        title={labels.clearTitle}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        {noteForm("clear-dispute")}
      </Sheet>
    </div>
  );
}
