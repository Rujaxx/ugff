"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { buttonClass } from "@/components/ui/state-panel";
import type en from "@/messages/en/votes.json";

type T = typeof en;

async function post(url: string, payload: unknown): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    return response.ok || response.status === 202;
  } catch {
    return false;
  }
}

/** Chairman and Vice Chairman: open a vote. */
export function NewVote({
  today,
  labels,
  open: openLabel,
}: {
  today: string;
  labels: T["form"];
  open: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [closesOn, setClosesOn] = useState("");
  const [quorum, setQuorum] = useState("50");
  const [approval, setApproval] = useState("50");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const q = Number(quorum);
    const a = Number(approval);
    if (!title.trim()) return setError(labels.errTitle);
    if (!description.trim()) return setError(labels.errDescription);
    if (!closesOn) return setError(labels.errDate);
    if (!Number.isInteger(q) || q < 1 || q > 100 || !Number.isInteger(a) || a < 1 || a > 99) {
      return setError(labels.errPercent);
    }
    setBusy(true);
    setError(null);
    const ok = await post("/api/proposals", {
      title: title.trim(),
      description: description.trim(),
      closesOn,
      quorumPercent: q,
      approvalPercent: a,
    });
    setBusy(false);
    if (!ok) return setError(labels.errFailed);
    setOpen(false);
    setTitle("");
    setDescription("");
    setClosesOn("");
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        data-testid="vote-new"
        onClick={() => setOpen(true)}
        className={`${buttonClass} w-full`}
      >
        {openLabel}
      </button>
      <Sheet open={open} title={labels.title} onClose={() => setOpen(false)} busy={busy}>
        <form onSubmit={submit} noValidate className="space-y-4">
          <Field id="vote-title" label={labels.name}>
            <input
              id="vote-title"
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field id="vote-description" label={labels.description}>
            <textarea
              id="vote-description"
              rows={4}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          <Field id="vote-closes" label={labels.closesOn}>
            <input
              id="vote-closes"
              type="date"
              min={today}
              value={closesOn}
              onChange={(e) => setClosesOn(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field id="vote-quorum" label={labels.quorum} hint={labels.hint}>
            <input
              id="vote-quorum"
              inputMode="numeric"
              value={quorum}
              onChange={(e) => setQuorum(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field id="vote-approval" label={labels.approval}>
            <input
              id="vote-approval"
              inputMode="numeric"
              value={approval}
              onChange={(e) => setApproval(e.target.value)}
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
            {busy ? labels.working : labels.save}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className="min-h-12 w-full rounded-card border border-line text-body"
          >
            {labels.cancel}
          </button>
        </form>
      </Sheet>
    </>
  );
}

/** Yes, No or Abstain: one tap, final. */
export function VoteButtons({
  id,
  choices,
  labels,
}: {
  id: string;
  choices: T["choices"];
  labels: { vote: string; final: string; working: string; errFailed: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cast(choice: "yes" | "no" | "abstain") {
    if (busy) return;
    setBusy(true);
    setError(null);
    const ok = await post(`/api/proposals/${id}/vote`, { choice });
    setBusy(false);
    if (!ok) return setError(labels.errFailed);
    router.refresh();
  }

  return (
    <section className="space-y-2" aria-label={labels.vote}>
      <h2 className="font-serif text-lead">{labels.vote}</h2>
      <div className="flex gap-2">
        {(["yes", "no", "abstain"] as const).map((choice) => (
          <button
            key={choice}
            type="button"
            data-testid={`vote-${choice}`}
            disabled={busy}
            onClick={() => cast(choice)}
            className="min-h-12 flex-1 rounded-card border border-line text-body font-medium disabled:opacity-60"
          >
            {choices[choice]}
          </button>
        ))}
      </div>
      <p className="text-meta text-ink-muted">{busy ? labels.working : labels.final}</p>
      {error ? (
        <p role="alert" className="text-body text-bad">
          {error}
        </p>
      ) : null}
    </section>
  );
}
