"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { buttonClass } from "@/components/ui/state-panel";

/**
 * Money and other permanent actions never run on one tap: this sheet states what will happen and
 * waits for a second, explicit tap. A bottom sheet on a phone, a centred card on a wide screen.
 */
export function ConfirmSheet({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  busyLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  busyLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-body"
      onCancel={(event) => {
        event.preventDefault(); // Escape: close through our state, not behind its back.
        if (!busy) onCancel();
      }}
      className="m-0 mt-auto w-full max-w-none rounded-t-sheet bg-page p-5 text-ink backdrop:bg-black/40 md:m-auto md:max-w-md md:rounded-card"
    >
      <h2 id="confirm-title" className="font-serif text-title">
        {title}
      </h2>
      <p id="confirm-body" className="mt-2 text-body text-ink-muted">
        {body}
      </p>
      <div className="mt-5 flex flex-col gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={`${buttonClass} w-full disabled:opacity-60`}
        >
          {busy ? (
            <>
              <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />
              {busyLabel}
            </>
          ) : (
            confirmLabel
          )}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="min-h-12 w-full rounded-card border border-line text-body"
        >
          {cancelLabel}
        </button>
      </div>
    </dialog>
  );
}
