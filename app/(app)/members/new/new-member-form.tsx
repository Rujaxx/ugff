"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { InviteLink } from "@/components/ui/invite-link";
import { PhoneField } from "@/components/ui/phone-field";
import { buttonClass } from "@/components/ui/state-panel";
import { parseRupees } from "@/lib/money";
import { normalizePhone } from "@/lib/validation/phone";

interface Labels {
  name: string;
  phone: string;
  phoneHint: string;
  email: string;
  role: string;
  roleOptions: { member: string; cashier: string; vice_chairman: string };
  contribution: string;
  contributionHint: string;
  month: string;
  submit: string;
  submitting: string;
  errName: string;
  errPhone: string;
  errEmail: string;
  errAmount: string;
  errMonth: string;
  errPhoneTaken: string;
  errEmailTaken: string;
  errFailed: string;
  doneTitle: string;
  /** Contains {name}. */
  doneBodyTemplate: string;
  addAnother: string;
  openMember: string;
  invite: {
    link: string;
    copy: string;
    copied: string;
    copyFailed: string;
    /** Contains {date}. */
    expiresTemplate: string;
  };
}

type Errors = Partial<
  Record<"name" | "phone" | "email" | "contribution" | "month" | "form", string>
>;
type Done = { memberId: string; name: string; url: string; expiresAt: string };

/** DD-MM-YYYY, in IST, from an ISO instant. */
function dmyIst(iso: string): string {
  const shifted = new Date(new Date(iso).getTime() + 5.5 * 3_600_000);
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  return `${d}-${m}-${shifted.getUTCFullYear()}`;
}

export function NewMemberForm({
  labels,
  currentMonth,
}: {
  labels: Labels;
  /** YYYY-MM, in IST. */
  currentMonth: string;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "cashier" | "vice_chairman">("member");
  const [amount, setAmount] = useState("");
  const [month, setMonth] = useState(currentMonth);
  const [errors, setErrors] = useState<Errors>({});
  const [focusTick, setFocusTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);

  // Move focus to the first field with an error, after it has rendered.
  useEffect(() => {
    if (focusTick === 0) return;
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusTick]);

  function reset() {
    setName("");
    setPhone("");
    setEmail("");
    setRole("member");
    setAmount("");
    setMonth(currentMonth);
    setErrors({});
    setDone(null);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    const found: Errors = {};
    const normalised = normalizePhone(phone);
    if (name.trim() === "") found.name = labels.errName;
    if (normalised === null) found.phone = labels.errPhone;
    if (email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      found.email = labels.errEmail;
    }
    let contributionPaise: number | undefined;
    if (amount.trim() !== "") {
      const paise = parseRupees(amount);
      if (paise === null || paise <= 0) found.contribution = labels.errAmount;
      else contributionPaise = paise;
      if (!month || month < currentMonth) found.month = labels.errMonth;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFocusTick((n) => n + 1);
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/members", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: normalised,
          email: email.trim() === "" ? null : email.trim(),
          role,
          ...(contributionPaise === undefined
            ? {}
            : { contributionPaise, effectiveFrom: `${month}-01` }),
        }),
      });
      if (response.ok) {
        const { data } = (await response.json()) as {
          data: { member: { id: string; name: string }; inviteUrl: string; expiresAt: string };
        };
        setDone({
          memberId: data.member.id,
          name: data.member.name,
          url: data.inviteUrl,
          expiresAt: data.expiresAt,
        });
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string; field?: string };
      } | null;
      const code = body?.error?.code;
      const next: Errors = {};
      if (code === "phone_taken") next.phone = labels.errPhoneTaken;
      else if (code === "email_taken") next.email = labels.errEmailTaken;
      else if (code === "invalid_input" && body?.error?.field === "phone") {
        next.phone = labels.errPhone;
      } else if (code === "invalid_input" && body?.error?.field === "email") {
        next.email = labels.errEmail;
      } else next.form = labels.errFailed;
      setErrors(next);
      setFocusTick((n) => n + 1);
    } catch {
      setErrors({ form: labels.errFailed });
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section
        aria-labelledby="done-title"
        className="space-y-4 rounded-card border border-line p-4"
      >
        <h2 id="done-title" className="font-serif text-lead">
          {labels.doneTitle}
        </h2>
        <p className="text-body">{labels.doneBodyTemplate.replace("{name}", done.name)}</p>
        <InviteLink
          url={done.url}
          labels={{
            ...labels.invite,
            expires: labels.invite.expiresTemplate.replace("{date}", dmyIst(done.expiresAt)),
          }}
        />
        <div className="flex flex-col gap-2 sm:flex-row">
          <Link href={`/members/${done.memberId}`} className={`${buttonClass} flex-1`}>
            {labels.openMember}
          </Link>
          <button
            type="button"
            onClick={reset}
            className="min-h-12 flex-1 rounded-card border border-line text-body"
          >
            {labels.addAnother}
          </button>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <Field id="name" label={labels.name} error={errors.name}>
        <input
          id="name"
          name="name"
          autoComplete="off"
          value={name}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "name-error" : undefined}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
        />
      </Field>
      <PhoneField
        id="phone"
        label={labels.phone}
        hint={labels.phoneHint}
        value={phone}
        onChange={setPhone}
        error={errors.phone}
        disabled={busy}
      />
      <Field id="email" label={labels.email} error={errors.email}>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="off"
          value={email}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "email-error" : undefined}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field id="role" label={labels.role}>
        <select
          id="role"
          value={role}
          onChange={(e) => setRole(e.target.value as typeof role)}
          className={inputClass}
        >
          <option value="member">{labels.roleOptions.member}</option>
          <option value="cashier">{labels.roleOptions.cashier}</option>
          <option value="vice_chairman">{labels.roleOptions.vice_chairman}</option>
        </select>
      </Field>
      <Field
        id="contribution"
        label={labels.contribution}
        hint={labels.contributionHint}
        error={errors.contribution}
      >
        <input
          id="contribution"
          inputMode="decimal"
          value={amount}
          aria-invalid={errors.contribution ? true : undefined}
          aria-describedby={errors.contribution ? "contribution-error" : "contribution-hint"}
          onChange={(e) => setAmount(e.target.value)}
          className={inputClass}
        />
      </Field>
      {amount.trim() !== "" ? (
        <Field id="month" label={labels.month} error={errors.month}>
          <input
            id="month"
            type="month"
            min={currentMonth}
            value={month}
            aria-invalid={errors.month ? true : undefined}
            aria-describedby={errors.month ? "month-error" : undefined}
            onChange={(e) => setMonth(e.target.value)}
            className={inputClass}
          />
        </Field>
      ) : null}
      {errors.form ? (
        <p role="alert" className="text-body text-bad">
          {errors.form}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full disabled:opacity-60`}>
        {busy ? (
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
