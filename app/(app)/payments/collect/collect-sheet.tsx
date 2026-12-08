"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CollectionRow } from "@/components/payments/collection-row";
import { MethodSegmented } from "@/components/payments/method-segmented";
import { AmountField } from "@/components/ui/amount-field";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { dmy } from "@/lib/format";
import { formatRupees, parseRupees } from "@/lib/money";
import type { OpenDue } from "@/lib/services/allocation";

type Method = "cash" | "upi" | "bank";
type View = "sheet" | "review" | "result";

interface Row {
  selected: boolean;
  amount: string;
  method: Method;
  reference: string;
  /** Already recorded in this visit: greyed out and not selectable again. */
  recorded: boolean;
}

interface Outcome {
  results: { index: number; ok: boolean; code?: string; field?: string }[];
  succeeded: number;
  failed: number;
}

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));

const plain = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

const refKey = (method: Method, reference: string) =>
  `${method}\u0000${reference.trim().toLowerCase()}`;

/** What is owed up to and including this month, arrears too. */
function owedSoFar(open: OpenDue[], thisMonth: string): number {
  return open.filter((d) => d.period <= thisMonth).reduce((sum, d) => sum + d.outstandingPaise, 0);
}

export function CollectSheet({
  heading,
  thisMonth,
  today,
  members,
  postsImmediately,
  labels,
  methods,
}: {
  heading: string;
  /** YYYY-MM. */
  thisMonth: string;
  /** YYYY-MM-DD in IST. */
  today: string;
  members: { id: string; name: string; open: OpenDue[] }[];
  postsImmediately: boolean;
  labels: Record<string, string>;
  methods: Record<Method, string>;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      members.map((m) => {
        const owed = owedSoFar(m.open, thisMonth);
        return [
          m.id,
          {
            selected: false,
            amount: owed > 0 ? plain(owed) : "",
            method: "cash",
            reference: "",
            recorded: false,
          },
        ];
      }),
    ),
  );
  const [allMethod, setAllMethod] = useState<Method>("cash");
  const [paidOn, setPaidOn] = useState(today);
  const [view, setView] = useState<View>("sheet");
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** From the dry run (review) or the real run (result): the verdict on each submitted row. */
  const [verdicts, setVerdicts] = useState<Record<string, { ok: boolean; message: string | null }>>(
    {},
  );

  const patch = (id: string, change: Partial<Row>) =>
    setRows((current) => ({ ...current, [id]: { ...current[id]!, ...change } }));

  // Every row's status, worked out from what is on the sheet right now.
  const view_ = useMemo(() => {
    const seen = new Map<string, number>();
    return members.map((m) => {
      const row = rows[m.id]!;
      const owed = owedSoFar(m.open, thisMonth);
      const paise = parseRupees(row.amount);
      const needsRef = row.method !== "cash" && row.reference.trim() === "";
      const key = row.reference.trim() ? refKey(row.method, row.reference) : null;
      const twice = key !== null && seen.has(key);
      if (key !== null) seen.set(key, (seen.get(key) ?? 0) + 1);
      const muted = owed === 0 || row.recorded;
      const selectable = !muted && !needsRef && paise !== null && paise > 0;
      return {
        member: m,
        row,
        owed,
        paise,
        needsRef,
        twice,
        muted,
        selectable,
        checked: row.selected && selectable,
        arrears: m.open.some((d) => d.period < thisMonth),
        fee: m.open
          .filter((d) => d.kind === "late_fee")
          .reduce((sum, d) => sum + d.outstandingPaise, 0),
      };
    });
  }, [members, rows, thisMonth]);

  const chosen = view_.filter((r) => r.checked);
  const total = chosen.reduce((sum, r) => sum + (r.paise ?? 0), 0);
  const blocked = chosen.some((r) => r.twice) || paidOn === "" || paidOn > today;
  const selectable = view_.filter((r) => r.selectable);
  const allSelected = selectable.length > 0 && selectable.every((r) => r.row.selected);

  function selectAll() {
    setRows((current) => {
      const next = { ...current };
      for (const r of selectable)
        next[r.member.id] = { ...next[r.member.id]!, selected: !allSelected };
      return next;
    });
  }

  function changeAllMethod(method: Method) {
    setAllMethod(method);
    setRows((current) =>
      Object.fromEntries(
        Object.entries(current).map(([id, row]) => [
          id,
          {
            ...row,
            method,
            // A UPI or bank row needs its reference before it can stay selected.
            selected: row.selected && (method === "cash" || row.reference.trim() !== ""),
          },
        ]),
      ),
    );
  }

  const items = () =>
    chosen.map((r) => ({
      memberId: r.member.id,
      amountPaise: r.paise!,
      method: r.row.method,
      reference: r.row.method === "cash" ? null : r.row.reference.trim(),
      paidOn,
    }));

  function messageFor(result: { code?: string; field?: string }): string {
    if (result.code === "duplicate_payment") return labels.errDuplicate!;
    if (result.code === "period_closed") return labels.errClosed!;
    if (result.code === "limit_exceeded") return labels.errLimit!;
    if (result.code === "wrong_state" || result.code === "not_found") return labels.errInactive!;
    if (result.code === "invalid_input") {
      if (result.field === "reference") return labels.errReference!;
      if (result.field === "paidOn") return labels.errDate!;
      if (result.field === "amountPaise") return labels.errAmount!;
    }
    return labels.errFailed!;
  }

  async function call(dryRun: boolean): Promise<Outcome | null> {
    const response = await fetch("/api/payments/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dryRun, items: items() }),
    });
    if (!response.ok) return null;
    return ((await response.json()) as { data: Outcome }).data;
  }

  function keepVerdicts(outcome: Outcome, ids: string[]) {
    setVerdicts(
      Object.fromEntries(
        outcome.results.map((r) => [
          ids[r.index]!,
          { ok: r.ok, message: r.ok ? null : messageFor(r) },
        ]),
      ),
    );
  }

  async function review() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // A dry run: the server judges every row exactly as a real run would, and saves nothing.
      const outcome = await call(true);
      if (!outcome) {
        setError(labels.errAll!);
        return;
      }
      keepVerdicts(
        outcome,
        chosen.map((r) => r.member.id),
      );
      setView("review");
    } catch {
      setError(labels.errAll!);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const ids = chosen.map((r) => r.member.id);
      const outcome = await call(false);
      setConfirming(false);
      if (!outcome) {
        setError(labels.errAll!);
        return;
      }
      keepVerdicts(outcome, ids);
      setRows((current) => {
        const next = { ...current };
        for (const r of outcome.results) {
          if (r.ok)
            next[ids[r.index]!] = { ...next[ids[r.index]!]!, recorded: true, selected: false };
        }
        return next;
      });
      setView("result");
      router.refresh();
    } catch {
      setConfirming(false);
      setError(labels.errAll!);
    } finally {
      setBusy(false);
    }
  }

  function retryFailed() {
    const failed = Object.entries(verdicts)
      .filter(([, v]) => !v.ok)
      .map(([id]) => id);
    setRows((current) => {
      const next = { ...current };
      for (const id of failed) next[id] = { ...next[id]!, selected: true };
      return next;
    });
    setVerdicts({});
    setView("sheet");
  }

  const money = (paise: number) => formatRupees(paise);

  // ---- Result ----
  if (view === "result") {
    const lines = Object.keys(verdicts);
    const failedCount = Object.values(verdicts).filter((v) => !v.ok).length;
    const okCount = lines.length - failedCount;
    return (
      <div className="mx-auto max-w-xl space-y-4 pb-28">
        <h1 className="font-serif text-title">{labels.resultTitle}</h1>
        <p role="status" className="text-body" data-testid="collect-summary">
          {fill(labels.summary!, { ok: okCount, failed: failedCount })}
        </p>
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {lines.map((id) => {
            const verdict = verdicts[id]!;
            const name = members.find((m) => m.id === id)?.name ?? "";
            return (
              <li
                key={id}
                className="flex items-start justify-between gap-3 px-4 py-3"
                data-testid="result-line"
              >
                <span className="text-body">{name}</span>
                <span className={`text-right text-meta ${verdict.ok ? "text-ok" : "text-bad"}`}>
                  {verdict.ok ? labels.recorded : verdict.message}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="fixed inset-x-0 bottom-16 z-10 space-y-2 border-t border-line bg-page px-4 py-3 md:bottom-0 md:left-60">
          <div className="mx-auto max-w-xl space-y-2">
            {failedCount > 0 ? (
              <button type="button" onClick={retryFailed} className={`${buttonClass} w-full`}>
                {fill(labels.retry!, { count: failedCount })}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => router.push("/payments")}
              className={
                failedCount > 0
                  ? "inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body"
                  : `${buttonClass} w-full`
              }
            >
              {labels.done}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---- Review ----
  if (view === "review") {
    return (
      <div className="mx-auto max-w-xl space-y-4 pb-28">
        <h1 className="font-serif text-title">{labels.reviewTitle}</h1>
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full text-left text-body">
            <thead className="bg-surface text-meta text-ink-muted">
              <tr>
                <th className="px-3 py-2 font-medium">{labels.colMember}</th>
                <th className="px-3 py-2 text-right font-medium">{labels.colAmount}</th>
                <th className="px-3 py-2 font-medium">{labels.colMethod}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {chosen.map((r) => {
                const verdict = verdicts[r.member.id];
                return (
                  <tr key={r.member.id} data-testid="review-row">
                    <td className="px-3 py-2">
                      {r.member.name}
                      {r.row.method !== "cash" ? (
                        <span className="block text-meta text-ink-muted">
                          {r.row.reference.trim()}
                        </span>
                      ) : null}
                      {verdict && !verdict.ok ? (
                        <span className="block text-meta text-bad">{verdict.message}</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right font-serif">{money(r.paise ?? 0)}</td>
                    <td className="px-3 py-2">{methods[r.row.method]}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-line font-medium">
                <td className="px-3 py-2">{labels.total}</td>
                <td className="px-3 py-2 text-right font-serif">{money(total)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        {error ? (
          <p role="alert" className="text-body text-bad">
            {error}
          </p>
        ) : null}
        <div className="fixed inset-x-0 bottom-16 z-10 space-y-2 border-t border-line bg-page px-4 py-3 md:bottom-0 md:left-60">
          <div className="mx-auto max-w-xl space-y-2">
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className={`${buttonClass} w-full`}
            >
              {fill(labels.submit!, { count: chosen.length })}
            </button>
            <button
              type="button"
              onClick={() => setView("sheet")}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body"
            >
              {labels.back}
            </button>
          </div>
        </div>
        <ConfirmSheet
          open={confirming}
          title={fill(labels.confirmTitle!, { count: chosen.length })}
          body={`${fill(labels.confirmBody!, { total: money(total), count: chosen.length, date: dmy(paidOn) })}${
            postsImmediately ? ` ${labels.postedNow}` : ""
          }`}
          confirmLabel={labels.confirm!}
          cancelLabel={labels.cancel!}
          busyLabel={labels.working!}
          busy={busy}
          onConfirm={() => void submit()}
          onCancel={() => setConfirming(false)}
        />
      </div>
    );
  }

  // ---- Sheet ----
  const editRow = editing ? view_.find((r) => r.member.id === editing) : null;
  return (
    <div className="mx-auto max-w-xl space-y-4 pb-28">
      <h1 className="font-serif text-title">{heading}</h1>

      <MethodSegmented
        label={labels.methodAll!}
        value={allMethod}
        onChange={changeAllMethod}
        options={(["cash", "upi", "bank"] as const).map((m) => ({ value: m, label: methods[m] }))}
      />
      <Field
        id="collect-date"
        label={labels.dateLabel!}
        error={paidOn > today ? labels.errDate : null}
      >
        <input
          id="collect-date"
          type="date"
          value={paidOn}
          max={today}
          onChange={(event) => setPaidOn(event.target.value)}
          aria-invalid={paidOn > today ? true : undefined}
          className={inputClass}
        />
      </Field>

      {members.length === 0 ? (
        <p className="text-body text-ink-muted">{labels.none}</p>
      ) : (
        <>
          <label className="flex min-h-12 items-center gap-3">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={selectAll}
              disabled={selectable.length === 0}
              className="size-6 accent-accent"
            />
            <span className="text-body font-medium">{labels.selectAll}</span>
          </label>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {view_.map((r) => (
              <CollectionRow
                key={r.member.id}
                name={r.member.name}
                amount={r.paise !== null && r.paise > 0 ? money(r.paise) : ""}
                meta={
                  r.muted
                    ? labels.paidInFull!
                    : `${methods[r.row.method]} · ${fill(labels.dueAmount!, { amount: money(r.owed) })}${
                        r.arrears ? ` · ${labels.arrears}` : ""
                      }${r.fee > 0 ? ` · ${fill(labels.lateFee!, { amount: money(r.fee) })}` : ""}`
                }
                warning={
                  r.twice ? labels.refTwice : r.needsRef && !r.muted ? labels.refNeeded : null
                }
                checked={r.checked}
                disabled={!r.selectable}
                muted={r.muted}
                onToggle={() => patch(r.member.id, { selected: !r.row.selected })}
                onEdit={() => setEditing(r.member.id)}
                editLabel={fill(labels.edit!, { name: r.member.name })}
              />
            ))}
          </ul>
        </>
      )}

      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}

      <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-page px-4 py-3 md:bottom-0 md:left-60">
        <div className="mx-auto flex max-w-xl items-center gap-3">
          <p className="flex-1 text-body" data-testid="collect-selected">
            {fill(labels.selected!, { count: chosen.length, total: money(total) })}
          </p>
          <button
            type="button"
            onClick={() => void review()}
            disabled={chosen.length === 0 || blocked || busy}
            className={`${buttonClass} px-6 disabled:opacity-50`}
          >
            {busy ? labels.checking : labels.review}
          </button>
        </div>
      </div>

      <Sheet
        open={editing !== null}
        title={editRow?.member.name ?? ""}
        onClose={() => setEditing(null)}
      >
        {editRow ? (
          <div className="space-y-4">
            <AmountField
              id="edit-amount"
              label={labels.editAmount!}
              value={editRow.row.amount}
              onChange={(value) => patch(editRow.member.id, { amount: value })}
              error={editRow.paise === null || editRow.paise <= 0 ? labels.errAmount : null}
            />
            <MethodSegmented
              label={labels.editMethod!}
              value={editRow.row.method}
              onChange={(method) =>
                patch(editRow.member.id, {
                  method,
                  selected:
                    editRow.row.selected &&
                    (method === "cash" || editRow.row.reference.trim() !== ""),
                })
              }
              options={(["cash", "upi", "bank"] as const).map((m) => ({
                value: m,
                label: methods[m],
              }))}
            />
            {editRow.row.method !== "cash" ? (
              <Field
                id="edit-reference"
                label={labels.editReference!}
                hint={labels.editReferenceHint}
              >
                <input
                  id="edit-reference"
                  type="text"
                  autoComplete="off"
                  maxLength={100}
                  value={editRow.row.reference}
                  onChange={(event) => patch(editRow.member.id, { reference: event.target.value })}
                  className={inputClass}
                />
              </Field>
            ) : null}
            <button
              type="button"
              onClick={() => setEditing(null)}
              className={`${buttonClass} w-full`}
            >
              {labels.save}
            </button>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
