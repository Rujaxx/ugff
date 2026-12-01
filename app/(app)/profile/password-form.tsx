"use client";

import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";

const MIN_LENGTH = 10;

interface Labels {
  current: string;
  next: string;
  nextHint: string;
  confirm: string;
  change: string;
  changing: string;
  changed: string;
  errCurrent: string;
  errCurrentEmpty: string;
  errShort: string;
  errMismatch: string;
  errLocked: string;
  errFailed: string;
}

type Errors = Partial<Record<"current" | "next" | "confirm" | "form", string>>;

/** Change own password. The server ends every other session and keeps this one. */
export function PasswordForm({ labels }: { labels: Labels }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setDone(false);

    const found: Errors = {};
    if (current === "") found.current = labels.errCurrentEmpty;
    if (next.length < MIN_LENGTH) found.next = labels.errShort;
    else if (confirm !== next) found.confirm = labels.errMismatch;
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const response = await fetch("/api/me/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      if (response.ok) {
        setCurrent("");
        setNext("");
        setConfirm("");
        setErrors({});
        setDone(true);
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string; field?: string };
      } | null;
      if (body?.error?.code === "account_locked") setErrors({ form: labels.errLocked });
      else if (body?.error?.field === "currentPassword") setErrors({ current: labels.errCurrent });
      else setErrors({ form: labels.errFailed });
    } catch {
      setErrors({ form: labels.errFailed });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <Field id="current-password" label={labels.current} error={errors.current}>
        <input
          id="current-password"
          type="password"
          autoComplete="current-password"
          value={current}
          aria-invalid={errors.current ? true : undefined}
          aria-describedby={errors.current ? "current-password-error" : undefined}
          onChange={(e) => setCurrent(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field id="new-password" label={labels.next} hint={labels.nextHint} error={errors.next}>
        <input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={next}
          aria-invalid={errors.next ? true : undefined}
          aria-describedby={errors.next ? "new-password-error" : "new-password-hint"}
          onChange={(e) => setNext(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field id="confirm-password" label={labels.confirm} error={errors.confirm}>
        <input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          aria-invalid={errors.confirm ? true : undefined}
          aria-describedby={errors.confirm ? "confirm-password-error" : undefined}
          onChange={(e) => setConfirm(e.target.value)}
          className={inputClass}
        />
      </Field>
      {errors.form ? (
        <p role="alert" className="text-body text-bad">
          {errors.form}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="text-body text-ok">
          {labels.changed}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
        {busy ? (
          <>
            <Loader2 aria-hidden="true" className="size-5 animate-spin" /> {labels.changing}
          </>
        ) : (
          labels.change
        )}
      </button>
    </form>
  );
}
