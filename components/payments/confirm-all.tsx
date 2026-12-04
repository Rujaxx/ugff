"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { formatRupees } from "@/lib/money";

export interface ConfirmAllLabels {
  waiting: string;
  button: string;
  title: string;
  body: string;
  submit: string;
  cancel: string;
  working: string;
  result: string;
  errFailed: string;
}

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));

/** MEM-60: tick my pending payments (all ticked to start) and confirm them together. */
export function ConfirmAll({
  items,
  labels,
}: {
  items: { id: string; label: string; amountPaise: number }[];
  labels: ConfirmAllLabels;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const chosen = items.filter((i) => !skipped.has(i.id));
  const total = formatRupees(chosen.reduce((sum, i) => sum + i.amountPaise, 0));

  function toggle(id: string) {
    setSkipped((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function submit() {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/payments/bulk/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: chosen.map((i) => i.id) }),
      });
      if (!response.ok) {
        setError(labels.errFailed);
        return;
      }
      const { data } = (await response.json()) as { data: { succeeded: number; failed: number } };
      setMessage(fill(labels.result, { ok: data.succeeded, failed: data.failed }));
      setOpen(false);
      setSkipped(new Set());
      router.refresh();
    } catch {
      setError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {message ? (
        <p role="status" data-testid="confirm-all-result" className="text-body">
          {message}
        </p>
      ) : null}
      {items.length > 0 ? (
        <section
          data-testid="confirm-all"
          className="space-y-2 rounded-card border border-accent bg-accent-soft p-3"
        >
          <p className="text-body">{labels.waiting}</p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMessage(null);
              setOpen(true);
            }}
            className={`${buttonClass} w-full`}
          >
            {labels.button}
          </button>
        </section>
      ) : null}

      <Sheet open={open} title={labels.title} onClose={() => setOpen(false)} busy={busy}>
        <div className="space-y-3">
          <p className="text-body text-ink-muted">{labels.body}</p>
          <ul className="max-h-[45vh] divide-y divide-line overflow-y-auto rounded-card border border-line">
            {items.map((item) => (
              <li key={item.id}>
                <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={!skipped.has(item.id)}
                    onChange={() => toggle(item.id)}
                    className="size-6 accent-accent"
                  />
                  <span className="flex-1 text-body">{item.label}</span>
                  <span className="font-serif text-lead">{formatRupees(item.amountPaise)}</span>
                </label>
              </li>
            ))}
          </ul>
          {error ? (
            <p role="alert" className="text-body text-bad">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || chosen.length === 0}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? (
              <>
                <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />
                {labels.working}
              </>
            ) : (
              fill(labels.submit, { count: chosen.length, total })
            )}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body"
          >
            {labels.cancel}
          </button>
        </div>
      </Sheet>
    </div>
  );
}
