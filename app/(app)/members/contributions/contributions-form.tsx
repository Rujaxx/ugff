"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { formatRupees, parseRupees } from "@/lib/money";

export interface ContributionLabels {
  amount: string;
  month: string;
  members: string;
  all: string;
  none: string;
  review: string;
  /** Has {count}. */
  title: string;
  /** Has {count}, {amount} and {month}. */
  body: string;
  confirm: string;
  cancel: string;
  working: string;
  errAmount: string;
  errNone: string;
  errMany: string;
  failed: string;
  /** Has {count}. */
  done: string;
  /** Has {names}. */
  notChanged: string;
}

export interface ContributionPerson {
  id: string;
  name: string;
  /** This month's amount, already formatted. */
  current: string;
}

export function ContributionsForm({
  people,
  labels,
  currentMonth,
}: {
  people: ContributionPerson[];
  labels: ContributionLabels;
  currentMonth: string;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string[]>([]);
  const [amount, setAmount] = useState("");
  const [month, setMonth] = useState(currentMonth);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const paise = parseRupees(amount);
  const monthText = `${month.slice(5)}-${month.slice(0, 4)}`;

  function review() {
    setMessage(null);
    if (paise === null || paise <= 0) return setError(labels.errAmount);
    if (chosen.length === 0) return setError(labels.errNone);
    if (chosen.length > 50) return setError(labels.errMany);
    setError(null);
    setOpen(true);
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch("/api/members/bulk-contribution-rules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          memberIds: chosen,
          amountPaise: paise,
          effectiveFrom: `${month}-01`,
        }),
      });
      if (!response.ok) return setError(labels.failed);
      const { data } = (await response.json()) as {
        data: { succeeded: number; results: { index: number; ok: boolean }[] };
      };
      const failed = data.results
        .filter((r) => !r.ok)
        .map((r) => people.find((p) => p.id === chosen[r.index])?.name ?? "");
      setMessage(
        [
          labels.done.replace("{count}", String(data.succeeded)),
          failed.length > 0 ? labels.notChanged.replace("{names}", failed.join(", ")) : "",
        ]
          .join(" ")
          .trim(),
      );
      setChosen([]);
      router.refresh();
    } catch {
      setError(labels.failed);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <div className="space-y-4">
      <Field id="amount" label={labels.amount}>
        <input
          id="amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className={inputClass}
        />
      </Field>
      <Field id="month" label={labels.month}>
        <input
          id="month"
          type="month"
          min={currentMonth}
          value={month}
          onChange={(e) => setMonth(e.target.value || currentMonth)}
          className={inputClass}
        />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-body font-medium">{labels.members}</legend>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setChosen(people.slice(0, 50).map((p) => p.id))}
            className="min-h-11 rounded-card border border-line px-3 text-body"
          >
            {labels.all}
          </button>
          <button
            type="button"
            onClick={() => setChosen([])}
            className="min-h-11 rounded-card border border-line px-3 text-body"
          >
            {labels.none}
          </button>
        </div>
        <ul className="divide-y divide-line rounded-card border border-line">
          {people.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-12 items-center gap-3 px-3">
                <input
                  type="checkbox"
                  checked={chosen.includes(p.id)}
                  onChange={(e) =>
                    setChosen((now) =>
                      e.target.checked ? [...now, p.id] : now.filter((id) => id !== p.id),
                    )
                  }
                  className="size-5"
                />
                <span className="flex-1 text-body">{p.name}</span>
                <span className="text-meta text-ink-muted">{p.current}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" data-testid="contribution-result" className="text-body">
          {message}
        </p>
      ) : null}
      <button type="button" onClick={review} className={`${buttonClass} w-full`}>
        {labels.review}
      </button>
      <ConfirmSheet
        open={open}
        title={labels.title.replace("{count}", String(chosen.length))}
        body={labels.body
          .replace("{count}", String(chosen.length))
          .replace("{amount}", paise === null ? "" : formatRupees(paise))
          .replace("{month}", monthText)}
        confirmLabel={labels.confirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void save()}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}
