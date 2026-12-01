"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { normalizePhone } from "@/lib/validation/phone";

interface Labels {
  address: string;
  emergencyName: string;
  emergencyPhone: string;
  email: string;
  save: string;
  saving: string;
  saved: string;
  errEmail: string;
  errEmailTaken: string;
  errPhone: string;
  errFailed: string;
}

type Errors = Partial<Record<"email" | "emergencyPhone" | "form", string>>;

/** The member's own address, emergency contact and email. Blank clears a field. */
export function ProfileForm({
  initial,
  labels,
}: {
  initial: { address: string; emergencyName: string; emergencyPhone: string; email: string };
  labels: Labels;
}) {
  const router = useRouter();
  const [address, setAddress] = useState(initial.address);
  const [emergencyName, setEmergencyName] = useState(initial.emergencyName);
  const [emergencyPhone, setEmergencyPhone] = useState(initial.emergencyPhone);
  const [email, setEmail] = useState(initial.email);
  const [errors, setErrors] = useState<Errors>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setSaved(false);

    const found: Errors = {};
    const phone = emergencyPhone.trim() === "" ? null : normalizePhone(emergencyPhone);
    if (emergencyPhone.trim() !== "" && phone === null) found.emergencyPhone = labels.errPhone;
    if (email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      found.email = labels.errEmail;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const response = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          address: address.trim(),
          emergencyContactName: emergencyName.trim(),
          emergencyContactPhone: phone ?? "",
          email: email.trim(),
        }),
      });
      if (response.ok) {
        setSaved(true);
        router.refresh();
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      setErrors(
        body?.error?.code === "email_taken"
          ? { email: labels.errEmailTaken }
          : { form: labels.errFailed },
      );
    } catch {
      setErrors({ form: labels.errFailed });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <Field id="address" label={labels.address}>
        <textarea
          id="address"
          rows={3}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          className={`${inputClass} py-2`}
        />
      </Field>
      <Field id="emergency-name" label={labels.emergencyName}>
        <input
          id="emergency-name"
          value={emergencyName}
          autoComplete="off"
          onChange={(e) => setEmergencyName(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field id="emergency-phone" label={labels.emergencyPhone} error={errors.emergencyPhone}>
        <input
          id="emergency-phone"
          type="tel"
          inputMode="numeric"
          autoComplete="off"
          value={emergencyPhone}
          aria-invalid={errors.emergencyPhone ? true : undefined}
          aria-describedby={errors.emergencyPhone ? "emergency-phone-error" : undefined}
          onChange={(e) => setEmergencyPhone(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field id="email" label={labels.email} error={errors.email}>
        <input
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "email-error" : undefined}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
      </Field>
      {errors.form ? (
        <p role="alert" className="text-body text-bad">
          {errors.form}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="text-body text-ok">
          {labels.saved}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
        {busy ? (
          <>
            <Loader2 aria-hidden="true" className="size-5 animate-spin" /> {labels.saving}
          </>
        ) : (
          labels.save
        )}
      </button>
    </form>
  );
}
