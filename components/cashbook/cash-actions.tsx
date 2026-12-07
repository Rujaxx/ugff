"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { formatRupees, parseRupees } from "@/lib/money";
import type en from "@/messages/en/cashbook.json";

type Account = "cash" | "bank";
type Kind = "interest" | "donation" | "other";
type Mode = "income" | "transfer";
type Problem = "amount" | "source" | "date" | "closed" | "funds" | "same" | "failed" | null;

const secondary = "min-h-12 w-full rounded-card border border-line text-body";

/** S22: "Record income" and "Move between cash and bank", each a sheet with a review step. */
export function CashActions({
  today,
  labels,
}: {
  /** Today in IST, the latest date allowed. */
  today: string;
  labels: (typeof en)["actions"];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  const [kind, setKind] = useState<Kind>("interest");
  const [source, setSource] = useState("");
  const [account, setAccount] = useState<Account>("bank");
  const [from, setFrom] = useState<Account>("cash");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);

  const to: Account = from === "cash" ? "bank" : "cash";
  const paise = parseRupees(amount);
  const name = (a: Account) => labels[a];

  function open(next: Mode) {
    setMode(next);
    setReviewing(false);
    setProblem(null);
    setAmount("");
    setSource("");
    setDate(today);
  }
  const close = () => setMode(null);

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!paise || paise <= 0) return setProblem("amount");
    if (mode === "income" && !source.trim()) return setProblem("source");
    if (!date || date > today) return setProblem("date");
    setProblem(null);
    setReviewing(true);
  }

  async function confirm() {
    if (busy || !paise) return;
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(
        mode === "income" ? "/api/cashbook/income" : "/api/cashbook/transfers",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            mode === "income"
              ? { kind, source: source.trim(), account, amountPaise: paise, date }
              : { from, to, amountPaise: paise, date },
          ),
        },
      );
      if (response.ok) {
        close();
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      setReviewing(false);
      setProblem(
        json?.error?.code === "insufficient_funds"
          ? "funds"
          : json?.error?.code === "period_closed"
            ? "closed"
            : "failed",
      );
      router.refresh();
    } catch {
      setReviewing(false);
      setProblem("failed");
    } finally {
      setBusy(false);
    }
  }

  const message: Record<Exclude<Problem, null>, string> = {
    amount: labels.errAmount,
    source: labels.errSource,
    date: labels.errDate,
    closed: labels.errClosed,
    funds: fill(labels.errFunds, { account: name(from) }),
    same: labels.errSame,
    failed: labels.errFailed,
  };

  const summary =
    mode === "income"
      ? [
          [labels.kind, labels[kind]],
          [labels.source, source.trim()],
          [labels.account, name(account)],
          [labels.amount, formatRupees(paise ?? 0)],
          [labels.date, dmy(date)],
        ]
      : [
          [labels.from, name(from)],
          [labels.to, name(to)],
          [labels.amount, formatRupees(paise ?? 0)],
          [labels.date, dmy(date)],
        ];

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={() => open("income")} className={`${buttonClass} flex-1`}>
          {labels.openIncome}
        </button>
        <button type="button" onClick={() => open("transfer")} className={`${secondary} flex-1`}>
          {labels.openTransfer}
        </button>
      </div>
      <Sheet
        open={mode !== null}
        title={
          reviewing ? labels.reviewTitle : mode === "income" ? labels.incomeTitle : labels.moveTitle
        }
        onClose={close}
        busy={busy}
      >
        {reviewing ? (
          <div className="space-y-4">
            <dl className="divide-y divide-line rounded-card border border-line">
              {summary.map(([term, value]) => (
                <div key={term} className="flex justify-between gap-3 px-4 py-2">
                  <dt className="text-body text-ink-muted">{term}</dt>
                  <dd className="text-body font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="text-meta text-ink-muted">
              {mode === "income" ? labels.incomeNote : labels.moveNote}
            </p>
            <button
              type="button"
              onClick={confirm}
              disabled={busy}
              className={`${buttonClass} w-full disabled:opacity-60`}
            >
              {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
              {busy ? labels.working : labels.confirm}
            </button>
            <button
              type="button"
              onClick={() => setReviewing(false)}
              disabled={busy}
              className={secondary}
            >
              {labels.back}
            </button>
          </div>
        ) : (
          <form onSubmit={review} noValidate className="space-y-4">
            {mode === "income" ? (
              <>
                <MethodSegmented<Kind>
                  label={labels.kind}
                  value={kind}
                  onChange={setKind}
                  options={(["interest", "donation", "other"] as const).map((k) => ({
                    value: k,
                    label: labels[k],
                  }))}
                />
                <Field id="income-source" label={labels.source}>
                  <input
                    id="income-source"
                    value={source}
                    maxLength={60}
                    onChange={(e) => setSource(e.target.value)}
                    className={inputClass}
                  />
                </Field>
                <MethodSegmented<Account>
                  label={labels.account}
                  value={account}
                  onChange={setAccount}
                  options={(["cash", "bank"] as const).map((a) => ({ value: a, label: name(a) }))}
                />
              </>
            ) : (
              <MethodSegmented<Account>
                label={labels.from}
                value={from}
                onChange={setFrom}
                options={[
                  { value: "cash", label: `${name("cash")} → ${name("bank")}` },
                  { value: "bank", label: `${name("bank")} → ${name("cash")}` },
                ]}
              />
            )}
            <AmountField
              id="cash-amount"
              label={labels.amount}
              value={amount}
              onChange={setAmount}
            />
            <Field id="cash-date" label={labels.date}>
              <input
                id="cash-date"
                type="date"
                max={today}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={inputClass}
              />
            </Field>
            {problem ? (
              <p role="alert" className="text-body text-bad">
                {message[problem]}
              </p>
            ) : null}
            <button type="submit" className={`${buttonClass} w-full`}>
              {labels.review}
            </button>
            <button type="button" onClick={close} className={secondary}>
              {labels.cancel}
            </button>
          </form>
        )}
      </Sheet>
    </>
  );
}
