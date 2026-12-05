"use client";

import { CircleDashed, Flag, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { ConfirmSheet } from "@/components/ui/confirm-sheet";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import { formatRupees } from "@/lib/money";
import type { ApprovalKind } from "@/lib/services/approvals";

/** One card on S07, with its texts already in the viewer's language. */
export interface ApprovalRow {
  kind: ApprovalKind;
  id: string;
  title: string;
  memberName: string;
  amountPaise: number;
  meta: string;
  href: string;
  selectable: boolean;
  ownRecording: boolean;
  disputed: boolean;
  /** Accessible name of its checkbox. */
  selectLabel: string;
}

export interface ApprovalLabels {
  waiting: string;
  disputed: string;
  empty: string;
  youRecorded: string;
  awaiting: string;
  disputedBadge: string;
  selectAll: string;
  selected: string;
  verify: string;
  reject: string;
  verifyConfirm: string;
  verifyConfirmBody: string;
  rejectReason: string;
  rejectSubmit: string;
  rejectTitle: string;
  cancel: string;
  working: string;
  resultVerified: string;
  resultRejected: string;
  alreadyVerified: string;
  alreadyRejected: string;
  alreadyDecided: string;
  own: string;
  failed: string;
  dismiss: string;
  errReason: string;
  errAll: string;
}

/** Where each kind that can be ticked is read and decided. */
const API: Record<ApprovalKind, string> = {
  payment: "/api/payments",
  repayment: "/api/loan-repayments",
  loan: "/api/loans",
  expense: "/api/expenses",
  correction: "/api/corrections",
};

/** The most that goes in one bulk call. */
const MAX_BATCH = 50;

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));

type Decision = "verify" | "reject";

interface Report {
  summary: string;
  failures: { id: string; name: string; reason: string }[];
}

export function ApprovalList({
  waiting,
  disputed,
  labels,
  verifyTitles,
  rejectBodies,
}: {
  waiting: ApprovalRow[];
  disputed: ApprovalRow[];
  labels: ApprovalLabels;
  /** Plural texts, prepared on the server for each possible count (index = count). */
  verifyTitles: string[];
  rejectBodies: string[];
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  const selectable = waiting.filter((r) => r.selectable);
  const chosen = selectable.filter((r) => picked.has(r.id));
  const total = formatRupees(chosen.reduce((sum, r) => sum + r.amountPaise, 0));
  const count = chosen.length;
  const allPicked = count > 0 && count === Math.min(selectable.length, MAX_BATCH);

  function toggle(id: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_BATCH) next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setPicked(allPicked ? new Set() : new Set(selectable.slice(0, MAX_BATCH).map((r) => r.id)));
  }

  /** Why one item was not changed, naming whoever got there first. */
  async function reasonFor(row: ApprovalRow, code: string | undefined): Promise<string> {
    if (code === "self_approval") return labels.own;
    if (code !== "wrong_state") return labels.failed;
    try {
      const response = await fetch(`${API[row.kind]}/${row.id}`);
      if (!response.ok) return labels.alreadyDecided;
      const { data } = (await response.json()) as {
        data: { status: string; verifiedBy: { name: string } | null };
      };
      const name = data.verifiedBy?.name;
      if (!name) return labels.alreadyDecided;
      if (data.status === "verified") return fill(labels.alreadyVerified, { name });
      if (data.status === "rejected") return fill(labels.alreadyRejected, { name });
      return labels.alreadyDecided;
    } catch {
      return labels.alreadyDecided;
    }
  }

  async function run(decision: Decision, text?: string) {
    if (busy || count === 0) return;
    const rows = chosen;
    setBusy(true);
    setError(null);
    try {
      // Payments and repayments have their own bulk calls; the report adds them up.
      const results: { row: ApprovalRow; ok: boolean; code?: string }[] = [];
      for (const kind of ["payment", "repayment"] as const) {
        const group = rows.filter((r) => r.kind === kind);
        if (group.length === 0) continue;
        const response = await fetch(`${API[kind]}/bulk/${decision}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ids: group.map((r) => r.id),
            ...(decision === "reject" ? { reason: text } : {}),
          }),
        });
        if (!response.ok) {
          setOpen(null);
          setError(labels.errAll);
          router.refresh();
          return;
        }
        const { data } = (await response.json()) as {
          data: { results: { index: number; ok: boolean; code?: string }[] };
        };
        results.push(...data.results.map((r) => ({ ...r, row: group[r.index]! })));
      }
      const failures = await Promise.all(
        results
          .filter((r) => !r.ok)
          .map(async (r) => ({
            id: r.row.id,
            name: r.row.memberName,
            reason: await reasonFor(r.row, r.code),
          })),
      );
      setReport({
        summary: fill(decision === "verify" ? labels.resultVerified : labels.resultRejected, {
          ok: results.length - failures.length,
          failed: failures.length,
        }),
        failures,
      });
      setPicked(new Set());
      setOpen(null);
      router.refresh();
    } catch {
      setOpen(null);
      setError(labels.errAll);
    } finally {
      setBusy(false);
    }
  }

  function submitReason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = reason.trim();
    if (text.length === 0 || text.length > 300) {
      setReasonError(labels.errReason);
      return;
    }
    void run("reject", text);
  }

  const card = (row: ApprovalRow) => (
    <li key={row.id} className="flex items-stretch" data-testid="approval-row">
      {row.selectable ? (
        <label className="flex w-14 shrink-0 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            checked={picked.has(row.id)}
            onChange={() => toggle(row.id)}
            aria-label={row.selectLabel}
            className="size-6 accent-accent"
          />
        </label>
      ) : (
        <span className="w-4 shrink-0" aria-hidden="true" />
      )}
      <Link
        href={row.href}
        className="flex min-h-14 flex-1 items-start justify-between gap-3 py-3 pr-4"
      >
        <span className="space-y-1">
          <span className="block text-body">{row.title}</span>
          <span className="block text-meta text-ink-muted">{row.meta}</span>
          {row.ownRecording ? (
            <span className="block text-meta text-warn">{labels.youRecorded}</span>
          ) : null}
        </span>
        <span className="flex flex-col items-end gap-1">
          <span className="font-serif text-lead">{formatRupees(row.amountPaise)}</span>
          {row.disputed ? (
            <Badge tone="bad" icon={Flag}>
              {labels.disputedBadge}
            </Badge>
          ) : (
            <Badge tone="warn" icon={CircleDashed}>
              {labels.awaiting}
            </Badge>
          )}
        </span>
      </Link>
    </li>
  );

  const listClass = "divide-y divide-line rounded-card border border-line bg-surface";

  return (
    <div className={`space-y-4 ${count > 0 ? "pb-40" : ""}`}>
      {report ? (
        <section
          role="status"
          data-testid="approval-report"
          className="space-y-1 rounded-card border border-line p-3"
        >
          <p className="text-body font-medium">{report.summary}</p>
          {report.failures.map((f) => (
            <p key={f.id} className="text-meta text-bad">
              {f.name}: {f.reason}
            </p>
          ))}
          <button
            type="button"
            onClick={() => setReport(null)}
            className="min-h-11 text-body text-accent"
          >
            {labels.dismiss}
          </button>
        </section>
      ) : null}

      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}

      {waiting.length === 0 && disputed.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">{labels.empty}</p>
      ) : null}

      {waiting.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-body font-medium">{labels.waiting}</h2>
          {selectable.length > 1 ? (
            <label className="flex min-h-11 items-center gap-3 px-4">
              <input
                type="checkbox"
                checked={allPicked}
                onChange={toggleAll}
                className="size-6 accent-accent"
              />
              <span className="text-body">{labels.selectAll}</span>
            </label>
          ) : null}
          <ul className={listClass}>{waiting.map(card)}</ul>
        </section>
      ) : null}

      {disputed.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-body font-medium">{labels.disputed}</h2>
          <ul className={listClass}>{disputed.map(card)}</ul>
        </section>
      ) : null}

      {count > 0 ? (
        <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-page px-4 py-3 md:bottom-0 md:left-60">
          <div className="mx-auto max-w-xl space-y-2">
            <p className="text-body" data-testid="approval-selected">
              {fill(labels.selected, { count, total })}
            </p>
            <button
              type="button"
              onClick={() => setOpen("verify")}
              className={`${buttonClass} w-full`}
            >
              {fill(labels.verify, { count, total })}
            </button>
            <button
              type="button"
              onClick={() => {
                setReason("");
                setReasonError(null);
                setOpen("reject");
              }}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body"
            >
              {labels.reject}
            </button>
          </div>
        </div>
      ) : null}

      <ConfirmSheet
        open={open === "verify"}
        title={verifyTitles[count] ?? ""}
        body={fill(labels.verifyConfirmBody, { total })}
        confirmLabel={labels.verifyConfirm}
        cancelLabel={labels.cancel}
        busyLabel={labels.working}
        busy={busy}
        onConfirm={() => void run("verify")}
        onCancel={() => setOpen(null)}
      />

      <Sheet
        open={open === "reject"}
        title={labels.rejectTitle}
        onClose={() => setOpen(null)}
        busy={busy}
      >
        <form onSubmit={submitReason} className="space-y-3" noValidate>
          <p className="text-body text-ink-muted">{fill(rejectBodies[count] ?? "", { total })}</p>
          <Field id="reject-reason" label={labels.rejectReason} error={reasonError}>
            <textarea
              id="reject-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={300}
              rows={3}
              aria-invalid={reasonError ? true : undefined}
              className={`${inputClass} py-2`}
            />
          </Field>
          <button
            type="submit"
            disabled={busy}
            className={`${buttonClass} w-full disabled:opacity-60`}
          >
            {busy ? (
              <>
                <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />
                {labels.working}
              </>
            ) : (
              labels.rejectSubmit
            )}
          </button>
          <button
            type="button"
            onClick={() => setOpen(null)}
            disabled={busy}
            className="inline-flex min-h-12 w-full items-center justify-center rounded-card border border-line text-body"
          >
            {labels.cancel}
          </button>
        </form>
      </Sheet>
    </div>
  );
}
