"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";

export interface RemindLabels {
  /** The text on the button. */
  button: string;
  /** Its accessible name, which says who it reminds. */
  name: string;
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  working: string;
  /** Has {sent} and {skipped}. */
  result: string;
  errFailed: string;
}

/** Send an in-app reminder to one overdue member, or to all of them when no id is given. */
export function RemindButton({
  memberIds,
  labels,
}: {
  memberIds?: string[];
  labels: RemindLabels;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  async function send() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/notifications/bulk-remind", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(memberIds ? { memberIds } : { all: true }),
      });
      if (!response.ok) {
        setMessage({ text: labels.errFailed, bad: true });
        return;
      }
      const { data } = (await response.json()) as {
        data: { sent: number; alreadyReminded: number };
      };
      setMessage({
        text: labels.result
          .replace("{sent}", String(data.sent))
          .replace("{skipped}", String(data.alreadyReminded)),
        bad: false,
      });
      router.refresh();
    } catch {
      setMessage({ text: labels.errFailed, bad: true });
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        aria-label={labels.name}
        onClick={() => {
          setMessage(null);
          setOpen(true);
        }}
        className="min-h-11 rounded-card border border-line px-3 text-body"
      >
        {labels.button}
      </button>
      {message ? (
        <span
          role="status"
          data-testid="remind-result"
          className={`text-meta ${message.bad ? "text-bad" : "text-ink-muted"}`}
        >
          {message.text}
        </span>
      ) : null}
      <ConfirmSheet
        open={open}
        title={labels.title}
        body={labels.body}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void send()}
        onCancel={() => setOpen(false)}
      />
    </span>
  );
}
