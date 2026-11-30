"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { formatRupees, parseRupees } from "@/lib/money";
import type { OpeningBalance } from "@/lib/services/cashbook";

interface Labels {
  title: string;
  cash: string;
  bank: string;
  hint: string;
  submit: string;
  confirmTitle: string;
  /** Contains {cash} and {bank}. */
  confirmBodyTemplate: string;
  confirm: string;
  cancel: string;
  saving: string;
  /** Contains {date}. */
  fixedNoteTemplate: string;
  errAmount: string;
  errNeedOne: string;
  errAlreadySet: string;
  errFailed: string;
}

/** DD-MM-YYYY from a stored YYYY-MM-DD. */
const display = (date: string) => date.split("-").reverse().join("-");

export function OpeningBalanceSection({
  initial,
  labels,
}: {
  initial: OpeningBalance;
  labels: Labels;
}) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [cash, setCash] = useState("");
  const [bank, setBank] = useState("");
  const [errors, setErrors] = useState<{ cash?: string; bank?: string; form?: string }>({});
  const [pending, setPending] = useState<{ cash: number; bank: number } | null>(null);
  const [busy, setBusy] = useState(false);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    const parse = (text: string, key: "cash" | "bank") => {
      if (text.trim() === "") return 0;
      const paise = parseRupees(text);
      if (paise === null) found[key] = labels.errAmount;
      return paise ?? 0;
    };
    const cashPaise = parse(cash, "cash");
    const bankPaise = parse(bank, "bank");
    if (!found.cash && !found.bank && cashPaise + bankPaise === 0) found.form = labels.errNeedOne;
    setErrors(found);
    if (Object.keys(found).length === 0) setPending({ cash: cashPaise, bank: bankPaise });
  }

  async function confirm() {
    if (!pending || busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/settings/opening-balance", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cashPaise: pending.cash, bankPaise: pending.bank }),
      });
      if (response.ok) {
        const { data } = (await response.json()) as { data: { openingBalance: OpeningBalance } };
        setState(data.openingBalance);
        router.refresh();
      } else if (response.status === 409) {
        setErrors({ form: labels.errAlreadySet });
        router.refresh();
      } else {
        setErrors({ form: labels.errFailed });
      }
    } catch {
      setErrors({ form: labels.errFailed });
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  return (
    <section
      aria-labelledby="opening-title"
      className="mx-auto mt-4 max-w-xl space-y-4 rounded-card border border-line p-4"
    >
      <h2 id="opening-title" className="font-serif text-lead">
        {labels.title}
      </h2>
      {state.set ? (
        <>
          <dl className="space-y-1 text-body">
            <div className="flex justify-between">
              <dt>{labels.cash}</dt>
              <dd data-testid="opening-cash">{formatRupees(state.cashPaise)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>{labels.bank}</dt>
              <dd data-testid="opening-bank">{formatRupees(state.bankPaise)}</dd>
            </div>
          </dl>
          <p className="text-meta text-ink-muted">
            {labels.fixedNoteTemplate.replace("{date}", display(state.entryDate ?? ""))}
          </p>
        </>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <p className="text-meta text-ink-muted">{labels.hint}</p>
          <Field id="openingCash" label={labels.cash} error={errors.cash}>
            <input
              id="openingCash"
              inputMode="decimal"
              value={cash}
              aria-invalid={errors.cash ? true : undefined}
              aria-describedby={errors.cash ? "openingCash-error" : undefined}
              onChange={(e) => setCash(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field id="openingBank" label={labels.bank} error={errors.bank}>
            <input
              id="openingBank"
              inputMode="decimal"
              value={bank}
              aria-invalid={errors.bank ? true : undefined}
              aria-describedby={errors.bank ? "openingBank-error" : undefined}
              onChange={(e) => setBank(e.target.value)}
              className={inputClass}
            />
          </Field>
          {errors.form ? (
            <p role="alert" className="text-meta text-bad">
              {errors.form}
            </p>
          ) : null}
          <button type="submit" className={`${buttonClass} w-full`}>
            {labels.submit}
          </button>
        </form>
      )}
      <ConfirmSheet
        open={pending !== null}
        title={labels.confirmTitle}
        body={labels.confirmBodyTemplate
          .replace("{cash}", formatRupees(pending?.cash ?? 0))
          .replace("{bank}", formatRupees(pending?.bank ?? 0))}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.saving}
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </section>
  );
}
