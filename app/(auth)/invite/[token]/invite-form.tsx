"use client";

import { Check, Circle, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";

interface Props {
  token: string;
  language: "en" | "hi";
  minLength: number;
  labels: {
    password: string;
    confirm: string;
    rule: string;
    mismatch: string;
    language: string;
    submit: string;
    submitting: string;
    serverError: string;
  };
  /** The language switch, rendered by the page. */
  children: ReactNode;
}

export function InviteForm({ token, language, minLength, labels, children }: Props) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const longEnough = password.length >= minLength;
  const matches = password === confirm;
  const mismatch = confirm.length > 0 && !matches ? labels.mismatch : null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting || !longEnough || !matches) return;
    setError(null);
    setSubmitting(true);
    try {
      const response = await fetch("/api/invite/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password, language }),
      });
      if (response.ok) {
        router.replace("/dashboard");
        router.refresh();
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = body?.error?.code;
      if (code === "invite_invalid" || code === "invite_used" || code === "invite_expired") {
        router.refresh(); // The page re-checks the link and shows the "not working" panel.
      } else {
        setError(labels.serverError);
      }
    } catch {
      setError(labels.serverError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <Field id="password" label={labels.password}>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          disabled={submitting}
          aria-describedby="password-rule"
          onChange={(event) => setPassword(event.target.value)}
          className={inputClass}
        />
        <p
          id="password-rule"
          className={`flex items-center gap-1.5 text-meta ${longEnough ? "text-ok" : "text-ink-muted"}`}
        >
          {longEnough ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <Circle size={16} aria-hidden="true" />
          )}
          {labels.rule}
        </p>
      </Field>
      <Field id="confirm" label={labels.confirm} error={mismatch}>
        <input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          disabled={submitting}
          aria-invalid={mismatch ? true : undefined}
          aria-describedby={mismatch ? "confirm-error" : undefined}
          onChange={(event) => setConfirm(event.target.value)}
          className={inputClass}
        />
      </Field>
      <div className="space-y-1.5">
        <p className="text-body font-medium">{labels.language}</p>
        {children}
      </div>
      {error ? (
        <p role="alert" className="text-meta text-bad">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={submitting || !longEnough || !matches || confirm.length === 0}
        className={`${buttonClass} w-full disabled:opacity-60`}
      >
        {submitting ? (
          <>
            <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />
            {labels.submitting}
          </>
        ) : (
          labels.submit
        )}
      </button>
    </form>
  );
}
