"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { AmountField } from "@/components/ui/amount-field";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { MemberPicker } from "@/components/ui/member-picker";
import { buttonClass } from "@/components/ui/state-panel";
import { currentPeriod, monthKey } from "@/lib/dates";
import { dmy, monthLabel } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { formatRupees, parseRupees } from "@/lib/money";
import { allocatePayment, type OpenDue } from "@/lib/services/allocation";

type Method = "cash" | "upi" | "bank";
type FieldName = "member" | "amount" | "reference" | "paidOn";

interface Labels {
  title: string;
  member: string;
  memberSearch: string;
  noMember: string;
  amount: string;
  amountHint: string;
  method: string;
  reference: string;
  referenceHint: string;
  paidOn: string;
  appliedTo: string;
  lateFeeLine: string;
  splitForFee: string;
  inAdvance: string;
  nothingOpen: string;
  review: string;
  confirmTitle: string;
  confirmBody: string;
  postedNow: string;
  confirm: string;
  cancel: string;
  working: string;
  errMember: string;
  errAmount: string;
  errReference: string;
  errDate: string;
  errClosed: string;
  errDuplicate: string;
  errLimit: string;
  errInactive: string;
  errFailed: string;
  split: string;
  splitAuto: string;
  splitTotal: string;
  splitFor: string;
  errSplit: string;
}

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

const keyOf = (d: { dueId: string; kind?: string }) => `${d.kind ?? "due"}:${d.dueId}`;

/** Rupees as a plain number for the box: 150000 paise -> "1500". */
const plain = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

/** What is owed up to and including this month (arrears too): the usual amount to collect. */
function owedSoFar(open: OpenDue[], thisMonth: string): number {
  return open.filter((d) => d.period <= thisMonth).reduce((sum, d) => sum + d.outstandingPaise, 0);
}

export function RecordForm({
  locale,
  members,
  initialMemberId,
  today,
  postsImmediately,
  labels,
  methods,
}: {
  locale: "en" | "hi";
  members: { id: string; name: string; open: OpenDue[] }[];
  initialMemberId: string | null;
  /** YYYY-MM-DD in IST. */
  today: string;
  postsImmediately: boolean;
  labels: Labels;
  methods: Record<Method, string>;
}) {
  const router = useRouter();
  const thisMonth = monthKey(currentPeriod(new Date()));
  const prefill = (id: string | null) => {
    const m = members.find((x) => x.id === id);
    const paise = m ? owedSoFar(m.open, thisMonth) : 0;
    return paise > 0 ? plain(paise) : "";
  };

  const [memberId, setMemberId] = useState<string | null>(initialMemberId);
  const [amount, setAmount] = useState(prefill(initialMemberId));
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);

  const member = members.find((m) => m.id === memberId) ?? null;
  const paise = parseRupees(amount);
  /** The recorder's own split, as typed per due id. Null: oldest first. */
  const [split, setSplit] = useState<Record<string, string> | null>(null);

  const splitLines = (member?.open ?? []).map((due) => {
    const typed = (split?.[keyOf(due)] ?? "").trim();
    return { due, typed, paise: typed === "" ? 0 : parseRupees(typed) };
  });
  const splitSum = splitLines.reduce((sum, line) => sum + (line.paise ?? 0), 0);
  const splitValid =
    splitSum === paise &&
    splitLines.every((l) => l.paise !== null && l.paise >= 0 && l.paise <= l.due.outstandingPaise);
  const chosenSplit = splitLines
    .filter((l) => (l.paise ?? 0) > 0)
    .map((l) => ({
      dueId: l.due.dueId,
      ...(l.due.kind === "late_fee" ? { kind: "late_fee" as const } : {}),
      amountPaise: l.paise!,
    }));

  /** Start the split from what would happen automatically. */
  function startSplit() {
    if (!member) return;
    const start: Record<string, string> = {};
    for (const due of member.open) start[keyOf(due)] = "";
    try {
      for (const a of allocatePayment({
        amountPaise: paise ?? 0,
        openDues: member.open,
        now: new Date(),
      })) {
        start[keyOf(a)] = plain(a.amountPaise);
      }
    } catch {
      // Not allocatable yet: start with empty boxes.
    }
    setSplit(start);
  }

  // The "applied to" preview uses the same rules as the server, so what you see is what happens.
  const preview = (() => {
    if (!member || paise === null || paise <= 0) return null;
    try {
      return {
        lines: allocatePayment({
          amountPaise: paise,
          openDues: member.open,
          now: new Date(),
        }).map((a) => {
          const due = member.open.find((d) => keyOf(d) === keyOf(a))!;
          const month = monthLabel(due.period, locale);
          return `${due.kind === "late_fee" ? fill(labels.lateFeeLine, { month }) : month} ${formatRupees(a.amountPaise)}`;
        }),
        error: null as string | null,
      };
    } catch (error) {
      return {
        lines: [] as string[],
        error: error instanceof AppError ? labels.errLimit : labels.errFailed,
      };
    }
  })();

  const firstOpen = member?.open[0];
  const advanceNote =
    member && firstOpen && firstOpen.period > thisMonth
      ? fill(labels.inAdvance, { month: monthLabel(firstOpen.period, locale) })
      : member && member.open.length === 0
        ? labels.nothingOpen
        : null;

  function pickMember(id: string) {
    setMemberId(id);
    setSplit(null);
    setAmount(prefill(id));
    setErrors((e) => ({ ...e, member: undefined, amount: undefined }));
  }

  function validate(): boolean {
    const found: Partial<Record<FieldName, string>> = {};
    if (!member) found.member = labels.errMember;
    if (paise === null || paise <= 0) found.amount = labels.errAmount;
    else if (preview?.error) found.amount = preview.error;
    else if (split && !splitValid) found.amount = labels.errSplit;
    if (method !== "cash" && reference.trim() === "") found.reference = labels.errReference;
    if (!paidOn || paidOn > today) found.paidOn = labels.errDate;
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setTimeout(
        () =>
          document
            .querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')
            ?.scrollIntoView({ block: "center" }),
        0,
      );
      return false;
    }
    return true;
  }

  function onReview(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (validate()) setReviewing(true);
  }

  async function submit() {
    if (busy || !member || paise === null) return;
    setBusy(true);
    setFormError(null);
    try {
      const response = await fetch("/api/payments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          memberId: member.id,
          amountPaise: paise,
          method,
          reference: method === "cash" ? null : reference.trim(),
          paidOn,
          ...(split ? { allocations: chosenSplit } : {}),
        }),
      });
      if (response.ok) {
        const json = (await response.json()) as { data: { payment: { id: string } } };
        router.push(`/payments?recorded=${json.data.payment.id}`);
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string; field?: string };
      } | null;
      const code = json?.error?.code;
      const field = json?.error?.field;
      setReviewing(false);
      // Typed values stay; the message goes under the field it belongs to.
      if (code === "duplicate_payment") setErrors({ reference: labels.errDuplicate });
      else if (code === "limit_exceeded") setErrors({ amount: labels.errLimit });
      else if (code === "wrong_state" && field === "memberId")
        setErrors({ member: labels.errInactive });
      else if (code === "period_closed") setErrors({ paidOn: labels.errClosed });
      else if (field === "paidOn") setErrors({ paidOn: labels.errDate });
      else if (field === "reference") setErrors({ reference: labels.errReference });
      else if (field === "amountPaise") setErrors({ amount: labels.errAmount });
      else if (field === "memberId") setErrors({ member: labels.errMember });
      else setFormError(labels.errFailed);
    } catch {
      setReviewing(false);
      setFormError(labels.errFailed);
    } finally {
      setBusy(false);
    }
  }

  const confirmBody = member
    ? `${fill(labels.confirmBody, {
        amount: formatRupees(paise ?? 0),
        method: methods[method],
        name: member.name,
        date: dmy(paidOn),
      })}${postsImmediately ? ` ${labels.postedNow}` : ""}`
    : "";

  return (
    <form onSubmit={onReview} noValidate className="mx-auto max-w-xl space-y-5 pb-24">
      <h1 className="font-serif text-title">{labels.title}</h1>

      <MemberPicker
        id="member"
        label={labels.member}
        searchLabel={labels.memberSearch}
        emptyLabel={labels.noMember}
        members={members}
        value={memberId}
        onChange={pickMember}
        error={errors.member}
      />

      <AmountField
        id="amount"
        label={labels.amount}
        value={amount}
        onChange={(value) => {
          setAmount(value);
          setErrors((e) => ({ ...e, amount: undefined }));
        }}
        error={errors.amount}
        hint={labels.amountHint}
      />

      <MethodSegmented
        label={labels.method}
        value={method}
        onChange={setMethod}
        options={(["cash", "upi", "bank"] as const).map((m) => ({ value: m, label: methods[m] }))}
      />

      {method !== "cash" ? (
        <Field
          id="reference"
          label={labels.reference}
          error={errors.reference}
          hint={labels.referenceHint}
        >
          <input
            id="reference"
            name="reference"
            type="text"
            autoComplete="off"
            value={reference}
            onChange={(event) => {
              setReference(event.target.value);
              setErrors((e) => ({ ...e, reference: undefined }));
            }}
            maxLength={100}
            aria-invalid={errors.reference ? true : undefined}
            aria-describedby={errors.reference ? "reference-error" : "reference-hint"}
            className={inputClass}
          />
        </Field>
      ) : null}

      <Field id="paidOn" label={labels.paidOn} error={errors.paidOn}>
        <input
          id="paidOn"
          name="paidOn"
          type="date"
          value={paidOn}
          max={today}
          onChange={(event) => {
            setPaidOn(event.target.value);
            setErrors((e) => ({ ...e, paidOn: undefined }));
          }}
          aria-invalid={errors.paidOn ? true : undefined}
          className={inputClass}
        />
      </Field>

      {member ? (
        <details className="rounded-card border border-line" open>
          <summary className="flex min-h-12 cursor-pointer items-center px-4 text-body font-medium">
            {labels.appliedTo}
          </summary>
          <div className="space-y-1 px-4 pb-3 text-body">
            {advanceNote ? <p className="text-ink-muted">{advanceNote}</p> : null}
            {preview?.error ? <p className="text-bad">{preview.error}</p> : null}
            {!split && preview && preview.lines.length > 0 ? (
              <ul data-testid="applied-to">
                {preview.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : null}
            {split ? (
              <div className="space-y-3 pt-1">
                {splitLines.map(({ due }) => (
                  <AmountField
                    key={keyOf(due)}
                    id={`split-${keyOf(due)}`}
                    label={fill(due.kind === "late_fee" ? labels.splitForFee : labels.splitFor, {
                      month: monthLabel(due.period, locale),
                      owed: formatRupees(due.outstandingPaise),
                    })}
                    value={split[keyOf(due)] ?? ""}
                    onChange={(value) => {
                      setSplit({ ...split, [keyOf(due)]: value });
                      setErrors((e) => ({ ...e, amount: undefined }));
                    }}
                  />
                ))}
                <p
                  data-testid="split-total"
                  className={`text-body ${splitValid ? "text-ok" : "text-warn"}`}
                >
                  {fill(labels.splitTotal, {
                    sum: formatRupees(splitSum),
                    total: formatRupees(paise ?? 0),
                  })}
                </p>
              </div>
            ) : null}
            {member.open.length > 0 ? (
              <button
                type="button"
                onClick={() => (split ? setSplit(null) : startSplit())}
                className="min-h-11 text-body text-accent"
              >
                {split ? labels.splitAuto : labels.split}
              </button>
            ) : null}
          </div>
        </details>
      ) : null}

      {formError ? (
        <p role="alert" className="text-body text-bad">
          {formError}
        </p>
      ) : null}

      <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-page px-4 py-3 md:bottom-0 md:left-60">
        <div className="mx-auto max-w-xl">
          <button type="submit" className={`${buttonClass} w-full`}>
            {labels.review}
          </button>
        </div>
      </div>

      <ConfirmSheet
        open={reviewing}
        title={fill(labels.confirmTitle, { amount: formatRupees(paise ?? 0) })}
        body={confirmBody}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void submit()}
        onCancel={() => setReviewing(false)}
      />
    </form>
  );
}
