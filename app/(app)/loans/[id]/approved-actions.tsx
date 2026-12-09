"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { fill } from "@/lib/fill";
import { formatRupees, parseRupees } from "@/lib/money";
import type en from "@/messages/en/loans.json";

const secondary = "min-h-12 w-full rounded-card border border-line text-body";

const asText = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

/** S16: an approved loan not yet paid out can be changed or withdrawn. */
export function ApprovedActions({
  loanId,
  canEdit,
  requestedPaise,
  approvedPaise,
  installments,
  firstDueOn,
  balancePaise,
  maxCount,
  today,
  labels,
  common,
}: {
  loanId: string;
  /** The Chairman or Vice Chairman; the borrower can only withdraw. */
  canEdit: boolean;
  requestedPaise: number;
  approvedPaise: number;
  installments: number;
  firstDueOn: string | null;
  balancePaise: number | null;
  maxCount: number;
  today: string;
  labels: (typeof en)["changeApproval"];
  common: (typeof en)["actions"];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"edit" | "withdraw" | null>(null);
  const [amount, setAmount] = useState(asText(approvedPaise));
  const [count, setCount] = useState(String(installments));
  const [first, setFirst] = useState(firstDueOn ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(next: "edit" | "withdraw") {
    setAmount(asText(approvedPaise));
    setCount(String(installments));
    setFirst(firstDueOn ?? "");
    setReason("");
    setError(null);
    setMode(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !mode) return;
    const paise = parseRupees(amount);
    const n = Number(count);
    if (mode === "edit") {
      if (!paise || paise > requestedPaise) return setError(labels.errAmount);
      if (!Number.isInteger(n) || n < 1 || n > maxCount) return setError(labels.errCount);
      if (first && first < today) return setError(labels.errDate);
    }
    if (!reason.trim()) return setError(labels.errReason);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/loans/${loanId}/${mode === "edit" ? "edit-approval" : "withdraw"}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            mode === "edit"
              ? {
                  approvedPaise: paise,
                  installments: n,
                  firstDueOn: first || null,
                  reason: reason.trim(),
                }
              : { reason: reason.trim() },
          ),
        },
      );
      if (response.ok) {
        setMode(null);
        router.refresh();
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = json?.error?.code;
      setError(
        code === "insufficient_funds"
          ? labels.errFunds
          : code === "invalid_input"
            ? labels.errCount
            : code === "limit_exceeded"
              ? labels.errAmount
              : code === "wrong_state"
                ? common.changed
                : common.failed,
      );
      if (code === "wrong_state") router.refresh();
    } catch {
      setError(common.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2" data-testid="approved-actions">
      {canEdit ? (
        <button type="button" onClick={() => open("edit")} className={secondary}>
          {labels.edit}
        </button>
      ) : null}
      <button type="button" onClick={() => open("withdraw")} className={secondary}>
        {labels.withdraw}
      </button>
      <Sheet
        open={mode !== null}
        title={mode === "edit" ? labels.editTitle : labels.withdrawTitle}
        onClose={() => setMode(null)}
        busy={busy}
      >
        <form onSubmit={submit} noValidate className="space-y-4">
          {mode === "edit" ? (
            <>
              <AmountField
                id="edit-amount"
                label={labels.amount}
                value={amount}
                onChange={setAmount}
                hint={
                  balancePaise === null
                    ? undefined
                    : fill(labels.asked, {
                        asked: formatRupees(requestedPaise),
                        balance: formatRupees(balancePaise),
                      })
                }
              />
              <Field id="edit-count" label={labels.count}>
                <input
                  id="edit-count"
                  inputMode="numeric"
                  value={count}
                  onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))}
                  className={inputClass}
                />
              </Field>
              <Field id="edit-first" label={labels.firstDate}>
                <input
                  id="edit-first"
                  type="date"
                  min={today}
                  value={first}
                  onChange={(e) => setFirst(e.target.value)}
                  className={inputClass}
                />
              </Field>
            </>
          ) : (
            <p className="text-body">{labels.withdrawBody}</p>
          )}
          <Field id="edit-reason" label={labels.reason}>
            <input
              id="edit-reason"
              value={reason}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              className={inputClass}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-body text-bad">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
            {busy ? common.working : mode === "edit" ? labels.save : labels.withdrawSubmit}
          </button>
          <button type="button" onClick={() => setMode(null)} disabled={busy} className={secondary}>
            {common.cancel}
          </button>
        </form>
      </Sheet>
    </div>
  );
}
