"use client";

import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { PhoneField } from "@/components/ui/phone-field";
import { buttonClass } from "@/components/ui/state-panel";
import { normalizePhone } from "@/lib/validation/phone";

interface Labels {
  phone: string;
  phoneHint: string;
  password: string;
  show: string;
  hide: string;
  submit: string;
  submitting: string;
  phoneInvalid: string;
  passwordRequired: string;
  wrong: string;
  serverError: string;
  unavailable: string;
  /** Contains `{time}`, replaced by the mm:ss countdown. */
  lockedTemplate: string;
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function LoginForm({ labels }: { labels: Labels }) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const remaining = lockedUntil ? Math.max(0, Math.ceil((lockedUntil - now) / 1000)) : 0;
  const locked = remaining > 0;

  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting || locked) return;
    setFormError(null);
    setPasswordError(null);

    const normalised = normalizePhone(phone);
    const badPhone = normalised === null;
    const noPassword = password.length === 0;
    setPhoneError(badPhone ? labels.phoneInvalid : null);
    if (noPassword) setPasswordError(labels.passwordRequired);
    if (badPhone || noPassword) return;

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone: normalised, password }),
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
      if (code === "account_locked") {
        const seconds = Number(response.headers.get("retry-after")) || 900;
        setNow(Date.now());
        setLockedUntil(Date.now() + seconds * 1000);
        setPassword("");
      } else if (code === "unauthenticated") {
        setPasswordError(labels.wrong);
        setPassword("");
      } else if (code === "invalid_input") {
        setPhoneError(labels.phoneInvalid);
      } else if (code === "db_unavailable") {
        setFormError(labels.unavailable);
      } else {
        setFormError(labels.serverError);
      }
    } catch {
      setFormError(labels.serverError);
    } finally {
      setSubmitting(false);
    }
  }

  const busy = submitting || locked;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {locked ? (
        <p role="alert" className="rounded-card bg-accent-soft px-3 py-2 text-body">
          {labels.lockedTemplate.replace("{time}", clock(remaining))}
        </p>
      ) : null}
      <PhoneField
        id="phone"
        label={labels.phone}
        hint={labels.phoneHint}
        value={phone}
        onChange={setPhone}
        error={phoneError}
        disabled={busy}
      />
      <Field id="password" label={labels.password} error={passwordError}>
        <div className="relative">
          <input
            id="password"
            name="password"
            type={reveal ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            disabled={busy}
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? "password-error" : undefined}
            onChange={(event) => setPassword(event.target.value)}
            className={`${inputClass} pr-12`}
          />
          <button
            type="button"
            onClick={() => setReveal((v) => !v)}
            aria-label={reveal ? labels.hide : labels.show}
            aria-pressed={reveal}
            disabled={busy}
            className="absolute inset-y-0 right-0 flex w-12 items-center justify-center"
          >
            {reveal ? (
              <EyeOff size={20} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Eye size={20} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
      </Field>
      {formError ? (
        <p role="alert" className="text-meta text-bad">
          {formError}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full disabled:opacity-60`}>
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
