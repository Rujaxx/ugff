"use client";

import { Loader2, MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { InviteLink } from "@/components/ui/invite-link";
import { PhoneField } from "@/components/ui/phone-field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { parseRupees } from "@/lib/money";
import { normalizePhone } from "@/lib/validation/phone";

type Role = "chairman" | "vice_chairman" | "cashier" | "member";
type Status = "active" | "invited" | "inactive";
type Dialog = "edit" | "role" | "contribution" | "deactivate" | "reactivate" | "invite" | null;

interface Labels {
  menu: string;
  edit: string;
  changeRole: string;
  deactivate: string;
  reactivate: string;
  newInvite: string;
  addContribution: string;
  contributionTitle: string;
  contributionAmount: string;
  contributionAmountHint: string;
  contributionMonth: string;
  errAmount: string;
  errMonth: string;
  cancel: string;
  save: string;
  saving: string;
  name: string;
  phone: string;
  phoneHint: string;
  email: string;
  role: string;
  roleOptions: { member: string; cashier: string; vice_chairman: string };
  roleHint: string;
  errName: string;
  errPhone: string;
  errEmail: string;
  errPhoneTaken: string;
  errEmailTaken: string;
  errLastRole: string;
  errLastOwner: string;
  errFailed: string;
  editTitle: string;
  roleTitle: string;
  deactivateTitle: string;
  deactivateBody: string;
  /** Contains {items}. */
  deactivateWarnTemplate: string;
  loansText: string;
  duesText: string;
  deactivateConfirm: string;
  reactivateTitle: string;
  reactivateBody: string;
  reactivateConfirm: string;
  inviteTitle: string;
  inviteBody: string;
  inviteCreate: string;
  close: string;
  invite: {
    link: string;
    copy: string;
    copied: string;
    copyFailed: string;
    /** Contains {date}. */
    expiresTemplate: string;
  };
}

/** DD-MM-YYYY, in IST, from an ISO instant. */
function dmyIst(iso: string): string {
  const shifted = new Date(new Date(iso).getTime() + 5.5 * 3_600_000);
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  return `${d}-${m}-${shifted.getUTCFullYear()}`;
}

async function send(method: string, url: string, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => null)) as {
    data?: unknown;
    error?: { code?: string; field?: string };
  } | null;
  return { ok: response.ok, code: json?.error?.code, field: json?.error?.field, data: json?.data };
}

/** S20 chairman actions: edit, change role, deactivate or reactivate, and an invite or reset link. */
export function MemberActions({
  member,
  impact,
  currentMonth,
  labels,
}: {
  member: {
    id: string;
    name: string;
    phone: string;
    email: string | null;
    role: Role;
    roles: Role[];
    status: Status;
  };
  impact: { openLoans: number; unpaidDues: number };
  /** YYYY-MM, in IST. */
  currentMonth: string;
  labels: Labels;
}) {
  const router = useRouter();
  const menu = useRef<HTMLDetailsElement>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Errors from the confirm sheets, shown on the page after the sheet closes. */
  const [banner, setBanner] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; phone?: string; email?: string }>(
    {},
  );
  const [name, setName] = useState(member.name);
  const [phone, setPhone] = useState(member.phone.replace(/^\+91/, ""));
  const [email, setEmail] = useState(member.email ?? "");
  const [held, setHeld] = useState<string[]>(
    member.roles.filter((r) => r !== "chairman" && r !== "member"),
  );
  const [amount, setAmount] = useState("");
  const [month, setMonth] = useState(currentMonth);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ url: string; expiresAt: string } | null>(null);

  const isChairman = member.role === "chairman";

  function open(next: Exclude<Dialog, null>) {
    menu.current?.removeAttribute("open");
    setError(null);
    setBanner(null);
    setFieldErrors({});
    setInvite(null);
    setAmount("");
    setMonth(currentMonth);
    setAmountError(null);
    setName(member.name);
    setPhone(member.phone.replace(/^\+91/, ""));
    setEmail(member.email ?? "");
    setHeld(member.roles.filter((r) => r !== "chairman" && r !== "member"));
    setDialog(next);
  }
  const close = () => {
    if (!busy) setDialog(null);
  };

  function messageFor(code?: string, field?: string): string {
    if (code === "phone_taken") return labels.errPhoneTaken;
    if (code === "email_taken") return labels.errEmailTaken;
    if (code === "last_role") return labels.errLastRole;
    if (code === "last_owner") return labels.errLastOwner;
    if (code === "invalid_input" && field === "phone") return labels.errPhone;
    if (code === "invalid_input" && field === "email") return labels.errEmail;
    return labels.errFailed;
  }

  /** Run a call; on success refresh the page data and close, on failure show the error. */
  async function run(call: () => ReturnType<typeof send>, onDone?: (data: unknown) => void) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await call();
      if (result.ok) {
        router.refresh();
        if (onDone) onDone(result.data);
        else setDialog(null);
      } else {
        const text = messageFor(result.code, result.field);
        if (dialog === "deactivate" || dialog === "reactivate") {
          setDialog(null);
          setBanner(text);
        } else if (result.code === "phone_taken") setFieldErrors({ phone: text });
        else if (result.code === "email_taken") setFieldErrors({ email: text });
        else setError(text);
      }
    } catch {
      setError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  function onEdit(event: FormEvent) {
    event.preventDefault();
    const found: typeof fieldErrors = {};
    const normalised = normalizePhone(phone);
    if (name.trim() === "") found.name = labels.errName;
    if (normalised === null) found.phone = labels.errPhone;
    if (email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      found.email = labels.errEmail;
    }
    setFieldErrors(found);
    if (Object.keys(found).length > 0) return;

    const changes: Record<string, unknown> = {};
    if (name.trim() !== member.name) changes.name = name.trim();
    if (normalised !== member.phone) changes.phone = normalised;
    const nextEmail = email.trim() === "" ? null : email.trim();
    if (nextEmail !== member.email) changes.email = nextEmail;
    if (Object.keys(changes).length === 0) {
      setDialog(null);
      return;
    }
    void run(() => send("PATCH", `/api/members/${member.id}`, changes));
  }

  function onContribution(event: FormEvent) {
    event.preventDefault();
    const paise = parseRupees(amount);
    if (paise === null || paise <= 0) return setAmountError(labels.errAmount);
    if (!month || month < currentMonth) return setAmountError(labels.errMonth);
    setAmountError(null);
    void run(() =>
      send("POST", `/api/members/${member.id}/contribution-rules`, {
        amountPaise: paise,
        effectiveFrom: `${month}-01`,
      }),
    );
  }

  function onRole(event: FormEvent) {
    event.preventDefault();
    const before = member.roles.filter((r) => r !== "member");
    const same =
      held.length === before.length && held.every((r) => (before as string[]).includes(r));
    const roles = held.length > 0 ? held : ["member"];
    if (same) {
      setDialog(null);
      return;
    }
    void run(() => send("PATCH", `/api/members/${member.id}`, { roles }));
  }

  const warnItems = [
    impact.openLoans > 0 ? labels.loansText : null,
    impact.unpaidDues > 0 ? labels.duesText : null,
  ].filter(Boolean);

  const item =
    "flex min-h-11 w-full items-center px-4 text-left text-body hover:bg-surface-2 focus-visible:bg-surface-2";

  return (
    <div className="flex flex-col items-end gap-2">
      {banner ? (
        <p role="alert" className="max-w-xs text-right text-meta text-bad">
          {banner}
        </p>
      ) : null}
      <div className="relative">
        <details ref={menu} className="group">
          <summary
            aria-label={labels.menu}
            className="flex min-h-11 w-11 cursor-pointer list-none items-center justify-center rounded-card border border-line [&::-webkit-details-marker]:hidden"
          >
            <MoreHorizontal size={20} aria-hidden="true" />
          </summary>
          <ul className="absolute right-0 z-10 mt-1 w-56 overflow-hidden rounded-card border border-line bg-page py-1 shadow-lg">
            <li>
              <button type="button" className={item} onClick={() => open("edit")}>
                {labels.edit}
              </button>
            </li>
            {!isChairman ? (
              <li>
                <button type="button" className={item} onClick={() => open("role")}>
                  {labels.changeRole}
                </button>
              </li>
            ) : null}
            {member.status !== "inactive" ? (
              <li>
                <button type="button" className={item} onClick={() => open("contribution")}>
                  {labels.addContribution}
                </button>
              </li>
            ) : null}
            {member.status === "invited" || (member.status === "active" && !isChairman) ? (
              <li>
                <button type="button" className={item} onClick={() => open("invite")}>
                  {labels.newInvite}
                </button>
              </li>
            ) : null}
            {!isChairman && member.status !== "inactive" ? (
              <li>
                <button
                  type="button"
                  className={`${item} text-bad`}
                  onClick={() => open("deactivate")}
                >
                  {labels.deactivate}
                </button>
              </li>
            ) : null}
            {member.status === "inactive" ? (
              <li>
                <button type="button" className={item} onClick={() => open("reactivate")}>
                  {labels.reactivate}
                </button>
              </li>
            ) : null}
          </ul>
        </details>

        <Sheet open={dialog === "edit"} title={labels.editTitle} onClose={close} busy={busy}>
          <form onSubmit={onEdit} noValidate className="space-y-4">
            <Field id="edit-name" label={labels.name} error={fieldErrors.name}>
              <input
                id="edit-name"
                value={name}
                aria-invalid={fieldErrors.name ? true : undefined}
                aria-describedby={fieldErrors.name ? "edit-name-error" : undefined}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
            </Field>
            <PhoneField
              id="edit-phone"
              label={labels.phone}
              hint={labels.phoneHint}
              value={phone}
              onChange={setPhone}
              error={fieldErrors.phone}
              disabled={busy}
            />
            <Field id="edit-email" label={labels.email} error={fieldErrors.email}>
              <input
                id="edit-email"
                type="email"
                value={email}
                aria-invalid={fieldErrors.email ? true : undefined}
                aria-describedby={fieldErrors.email ? "edit-email-error" : undefined}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
              />
            </Field>
            {error ? (
              <p role="alert" className="text-body text-bad">
                {error}
              </p>
            ) : null}
            <SheetButtons labels={labels} busy={busy} onCancel={close} />
          </form>
        </Sheet>

        <Sheet open={dialog === "role"} title={labels.roleTitle} onClose={close} busy={busy}>
          <form onSubmit={onRole} noValidate className="space-y-4">
            <fieldset className="space-y-1">
              <legend className="text-body font-medium">{labels.role}</legend>
              <p className="text-meta text-ink-muted">{labels.roleHint}</p>
              {(["vice_chairman", "cashier"] as const).map((key) => (
                <label key={key} className="flex min-h-11 items-center gap-3 text-body">
                  <input
                    type="checkbox"
                    checked={held.includes(key)}
                    onChange={(e) =>
                      setHeld(e.target.checked ? [...held, key] : held.filter((r) => r !== key))
                    }
                    className="size-5"
                  />
                  {labels.roleOptions[key]}
                </label>
              ))}
            </fieldset>
            {error ? (
              <p role="alert" className="text-body text-bad">
                {error}
              </p>
            ) : null}
            <SheetButtons labels={labels} busy={busy} onCancel={close} />
          </form>
        </Sheet>

        <Sheet
          open={dialog === "contribution"}
          title={labels.contributionTitle}
          onClose={close}
          busy={busy}
        >
          <form onSubmit={onContribution} noValidate className="space-y-4">
            <Field
              id="rule-amount"
              label={labels.contributionAmount}
              hint={labels.contributionAmountHint}
              error={amountError}
            >
              <input
                id="rule-amount"
                inputMode="decimal"
                value={amount}
                aria-invalid={amountError ? true : undefined}
                aria-describedby={amountError ? "rule-amount-error" : "rule-amount-hint"}
                onChange={(e) => setAmount(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field id="rule-month" label={labels.contributionMonth}>
              <input
                id="rule-month"
                type="month"
                min={currentMonth}
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className={inputClass}
              />
            </Field>
            {error ? (
              <p role="alert" className="text-body text-bad">
                {error}
              </p>
            ) : null}
            <SheetButtons labels={labels} busy={busy} onCancel={close} />
          </form>
        </Sheet>

        <ConfirmSheet
          open={dialog === "deactivate"}
          title={labels.deactivateTitle}
          body={
            warnItems.length > 0
              ? `${labels.deactivateBody} ${labels.deactivateWarnTemplate.replace("{items}", warnItems.join(", "))}`
              : labels.deactivateBody
          }
          confirmLabel={labels.deactivateConfirm}
          cancelLabel={labels.cancel}
          busyLabel={labels.saving}
          busy={busy}
          onCancel={close}
          onConfirm={() =>
            run(() => send("POST", `/api/members/${member.id}/deactivate`, { confirm: true }))
          }
        />

        <ConfirmSheet
          open={dialog === "reactivate"}
          title={labels.reactivateTitle}
          body={labels.reactivateBody}
          confirmLabel={labels.reactivateConfirm}
          cancelLabel={labels.cancel}
          busyLabel={labels.saving}
          busy={busy}
          onCancel={close}
          onConfirm={() => run(() => send("POST", `/api/members/${member.id}/reactivate`))}
        />

        <Sheet open={dialog === "invite"} title={labels.inviteTitle} onClose={close} busy={busy}>
          {invite ? (
            <div className="space-y-4">
              <InviteLink
                url={invite.url}
                labels={{
                  ...labels.invite,
                  expires: labels.invite.expiresTemplate.replace(
                    "{date}",
                    dmyIst(invite.expiresAt),
                  ),
                }}
              />
              <button type="button" onClick={close} className={`${buttonClass} w-full`}>
                {labels.close}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-body text-ink-muted">{labels.inviteBody}</p>
              {error ? (
                <p role="alert" className="text-body text-bad">
                  {error}
                </p>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(
                    () => send("POST", `/api/members/${member.id}/invite`),
                    (data) => {
                      const d = data as { inviteUrl: string; expiresAt: string };
                      setInvite({ url: d.inviteUrl, expiresAt: d.expiresAt });
                    },
                  )
                }
                className={`${buttonClass} w-full disabled:opacity-60`}
              >
                {labels.inviteCreate}
              </button>
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="min-h-12 w-full rounded-card border border-line text-body"
              >
                {labels.cancel}
              </button>
            </div>
          )}
        </Sheet>
      </div>
    </div>
  );
}

function SheetButtons({
  labels,
  busy,
  onCancel,
}: {
  labels: Pick<Labels, "save" | "saving" | "cancel">;
  busy: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <button type="submit" disabled={busy} className={`${buttonClass} w-full disabled:opacity-60`}>
        {busy ? (
          <>
            <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />
            {labels.saving}
          </>
        ) : (
          labels.save
        )}
      </button>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="min-h-12 w-full rounded-card border border-line text-body"
      >
        {labels.cancel}
      </button>
    </div>
  );
}
