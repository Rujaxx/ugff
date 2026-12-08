"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";

/** End an announcement now, after a second tap. */
export function EndButton({
  id,
  labels,
}: {
  id: string;
  labels: {
    end: string;
    ending: string;
    title: string;
    body: string;
    yes: string;
    no: string;
    failed: string;
  };
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function end() {
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(`/api/announcements/${id}/end`, { method: "POST" });
      if (response.ok) {
        setAsking(false);
        router.refresh();
      } else {
        setError(true);
        setAsking(false);
        router.refresh();
      }
    } catch {
      setError(true);
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setAsking(true)}
        className="inline-flex min-h-11 items-center text-body text-accent underline"
      >
        {labels.end}
      </button>
      {error ? (
        <p role="alert" className="text-meta text-bad">
          {labels.failed}
        </p>
      ) : null}
      <ConfirmSheet
        open={asking}
        title={labels.title}
        body={labels.body}
        confirmLabel={labels.yes}
        cancelLabel={labels.no}
        busyLabel={labels.ending}
        busy={busy}
        onConfirm={end}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
