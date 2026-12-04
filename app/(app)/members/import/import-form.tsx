"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ChangeEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { parseMemberList, type ImportRow } from "@/lib/member-import";
import { formatRupees } from "@/lib/money";

export interface ImportLabels {
  paste: string;
  pasteHint: string;
  file: string;
  month: string;
  review: string;
  working: string;
  reviewTitle: string;
  rowOk: string;
  missingName: string;
  missingPhone: string;
  badPhone: string;
  duplicatePhone: string;
  duplicateEmail: string;
  badEmail: string;
  badRole: string;
  badAmount: string;
  badRow: string;
  skip: string;
  /** Has {count}. */
  add: string;
  fixFirst: string;
  tooMany: string;
  empty: string;
  failed: string;
  /** Has {count}. */
  doneTitle: string;
  /** Has {count}. */
  skipped: string;
  copyAll: string;
  copied: string;
  copyFailed: string;
  linksNote: string;
  backToMembers: string;
  again: string;
}

interface RowResult {
  index: number;
  ok: boolean;
  code?: string;
  field?: string;
}

interface Link_ {
  index: number;
  name: string;
  inviteUrl: string;
}

const MAX_ROWS = 50;

function statusText(row: ImportRow, result: RowResult, labels: ImportLabels): string {
  if (result.ok) return labels.rowOk;
  if (result.code === "phone_taken") return labels.duplicatePhone;
  if (result.code === "email_taken") return labels.duplicateEmail;
  if (result.field === "name") return labels.missingName;
  if (result.field === "phone") return row.phone ? labels.badPhone : labels.missingPhone;
  if (result.field === "email") return labels.badEmail;
  if (result.field === "role") return labels.badRole;
  if (result.field === "contributionPaise") return labels.badAmount;
  return labels.badRow;
}

export function ImportForm({
  labels,
  currentMonth,
}: {
  labels: ImportLabels;
  /** YYYY-MM, in IST. */
  currentMonth: string;
}) {
  const [text, setText] = useState("");
  const [month, setMonth] = useState(currentMonth);
  const [review, setReview] = useState<{ rows: ImportRow[]; results: RowResult[] } | null>(null);
  const [skip, setSkip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ links: Link_[]; skipped: number } | null>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const linkBox = useRef<HTMLTextAreaElement>(null);

  async function call(rows: ImportRow[], extra: { dryRun?: boolean; skipInvalid?: boolean }) {
    const response = await fetch("/api/members/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: rows, effectiveFrom: `${month}-01`, ...extra }),
    });
    if (!response.ok) return null;
    return (
      (await response.json()) as {
        data: { results: RowResult[]; links: Link_[]; failed: number; blocked: boolean };
      }
    ).data;
  }

  async function check() {
    const rows = parseMemberList(text);
    setError(null);
    setReview(null);
    if (rows.length === 0) return setError(labels.empty);
    if (rows.length > MAX_ROWS) return setError(labels.tooMany);
    setBusy(true);
    try {
      const data = await call(rows, { dryRun: true });
      if (data) setReview({ rows, results: data.results });
      else setError(labels.failed);
    } catch {
      setError(labels.failed);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!review || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await call(review.rows, { skipInvalid: skip });
      if (!data) setError(labels.failed);
      else if (data.blocked) setReview({ rows: review.rows, results: data.results });
      else setDone({ links: data.links, skipped: data.failed });
    } catch {
      setError(labels.failed);
    } finally {
      setBusy(false);
    }
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setText(await file.text());
    setReview(null);
  }

  if (done) {
    const all = done.links.map((l) => `${l.name}: ${l.inviteUrl}`).join("\n");
    return (
      <section aria-labelledby="done-title" className="space-y-3">
        <h2 id="done-title" className="font-serif text-lead">
          {labels.doneTitle.replace("{count}", String(done.links.length))}
        </h2>
        {done.skipped > 0 ? (
          <p className="text-body">{labels.skipped.replace("{count}", String(done.skipped))}</p>
        ) : null}
        <textarea
          ref={linkBox}
          readOnly
          dir="ltr"
          data-testid="all-links"
          aria-label={labels.copyAll}
          rows={Math.min(12, done.links.length + 1)}
          value={all}
          onFocus={(e) => e.currentTarget.select()}
          className={`${inputClass} py-2`}
        />
        <button
          type="button"
          className={`${buttonClass} w-full`}
          onClick={async () => {
            linkBox.current?.select();
            try {
              await navigator.clipboard.writeText(all);
              setCopied("copied");
            } catch {
              setCopied("failed");
            }
          }}
        >
          {copied === "copied" ? labels.copied : labels.copyAll}
        </button>
        <p role="status" className="text-meta text-ink-muted">
          {copied === "failed" ? labels.copyFailed : labels.linksNote}
        </p>
        <Link href="/members" className="inline-flex min-h-11 items-center text-body underline">
          {labels.backToMembers}
        </Link>
      </section>
    );
  }

  const good = review?.results.filter((r) => r.ok).length ?? 0;
  const bad = (review?.results.length ?? 0) - good;
  const blocked = bad > 0 && !skip;

  return (
    <div className="space-y-4">
      <Field id="list" label={labels.paste} hint={labels.pasteHint}>
        <textarea
          id="list"
          rows={8}
          value={text}
          aria-describedby="list-hint"
          onChange={(e) => {
            setText(e.target.value);
            setReview(null);
          }}
          className={`${inputClass} py-2`}
        />
      </Field>
      <Field id="file" label={labels.file}>
        <input
          id="file"
          type="file"
          accept=".csv,.tsv,.txt,text/csv"
          onChange={(e) => void readFile(e)}
          className="min-h-11 w-full text-body"
        />
      </Field>
      <Field id="month" label={labels.month}>
        <input
          id="month"
          type="month"
          min={currentMonth}
          value={month}
          onChange={(e) => {
            setMonth(e.target.value || currentMonth);
            setReview(null);
          }}
          className={inputClass}
        />
      </Field>
      <button type="button" disabled={busy} onClick={() => void check()} className={buttonClass}>
        {busy ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : null}
        {busy ? labels.working : labels.review}
      </button>
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}

      {review ? (
        <section aria-labelledby="review-title" className="space-y-3">
          <h2 id="review-title" className="font-serif text-lead">
            {labels.reviewTitle}
          </h2>
          <ul className="divide-y divide-line rounded-card border border-line">
            {review.rows.map((row, index) => {
              const result = review.results[index]!;
              return (
                <li key={index} data-testid="import-row" className="px-3 py-2">
                  <span className="flex justify-between gap-3">
                    <span className="text-body">{row.name || "—"}</span>
                    <span className={`text-body ${result.ok ? "" : "text-bad"}`}>
                      {statusText(row, result, labels)}
                    </span>
                  </span>
                  <span className="block break-all text-meta text-ink-muted">
                    {[
                      row.phone,
                      row.email,
                      row.role,
                      row.contributionPaise ? formatRupees(row.contributionPaise) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              );
            })}
          </ul>
          {bad > 0 ? (
            <label className="flex min-h-11 items-center gap-3 text-body">
              <input
                type="checkbox"
                checked={skip}
                onChange={(e) => setSkip(e.target.checked)}
                className="size-5"
              />
              {labels.skip}
            </label>
          ) : null}
          {blocked ? <p className="text-meta text-ink-muted">{labels.fixFirst}</p> : null}
          <button
            type="button"
            disabled={busy || blocked || good === 0}
            onClick={() => void save()}
            className={`${buttonClass} w-full disabled:opacity-50`}
          >
            {busy ? labels.working : labels.add.replace("{count}", String(good))}
          </button>
        </section>
      ) : null}
    </div>
  );
}
