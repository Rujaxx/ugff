"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import type en from "@/messages/en/announcements.json";

/** Chairman and Vice Chairman: write an announcement in a sheet. */
export function PostSheet({
  today,
  labels,
}: {
  today: string;
  labels: (typeof en)["form"] & { open: string };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);
  const [endsOn, setEndsOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!title.trim()) return setError(labels.errTitle);
    if (!body.trim()) return setError(labels.errBody);
    if (endsOn && endsOn < today) return setError(labels.errDate);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/announcements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, body, pinned, endsOn: endsOn || undefined }),
      });
      if (response.ok) {
        setOpen(false);
        setTitle("");
        setBody("");
        setPinned(false);
        setEndsOn("");
        router.refresh();
        return;
      }
      setError(labels.errFailed);
    } catch {
      setError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${buttonClass} w-full`}>
        {labels.open}
      </button>
      <Sheet open={open} title={labels.title} onClose={() => setOpen(false)} busy={busy}>
        <form onSubmit={submit} noValidate className="space-y-4">
          <Field id="announcement-title" label={labels.name}>
            <input
              id="announcement-title"
              value={title}
              maxLength={100}
              onChange={(e) => setTitle(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field
            id="announcement-body"
            label={labels.body}
            hint={fill(labels.count, { count: body.length })}
          >
            <textarea
              id="announcement-body"
              rows={5}
              maxLength={1000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          <label className="flex min-h-11 items-center gap-3 text-body">
            <input
              type="checkbox"
              checked={pinned}
              onChange={(e) => setPinned(e.target.checked)}
              className="size-5"
            />
            {labels.pin}
          </label>
          <Field id="announcement-ends" label={labels.endsOn}>
            <input
              id="announcement-ends"
              type="date"
              min={today}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-body text-bad">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {busy ? labels.working : labels.submit}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className="min-h-12 w-full rounded-card border border-line text-body"
          >
            {labels.cancel}
          </button>
        </form>
      </Sheet>
    </>
  );
}
