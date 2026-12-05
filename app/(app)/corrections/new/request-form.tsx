"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import type { CorrectionTarget } from "@/lib/validation/correction.schema";
import type en from "@/messages/en/corrections.json";

export function RequestForm({
  targetType,
  targetId,
  labels,
}: {
  targetType: CorrectionTarget;
  targetId: string;
  labels: (typeof en)["new"];
}) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ reason?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!reason.trim()) return setErrors({ reason: labels.errReason });
    setBusy(true);
    setErrors({});
    try {
      const response = await fetch("/api/corrections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetType, targetId, reason: reason.trim() }),
      });
      const json = (await response.json().catch(() => null)) as {
        data?: { correction: { id: string } };
        error?: { code?: string };
      } | null;
      if (response.ok && json?.data) {
        router.push(`/corrections/${json.data.correction.id}`);
        router.refresh();
        return;
      }
      const code = json?.error?.code;
      setErrors({
        form:
          code === "wrong_state"
            ? labels.errChanged
            : code === "forbidden"
              ? labels.errNobody
              : labels.errFailed,
      });
      setBusy(false);
    } catch {
      setErrors({ form: labels.errFailed });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field id="reason" label={labels.reason} error={errors.reason}>
        <textarea
          id="reason"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-invalid={errors.reason ? true : undefined}
          className={`${inputClass} py-2`}
        />
      </Field>
      {errors.form ? (
        <p role="alert" className="text-body text-bad">
          {errors.form}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={`${buttonClass} w-full disabled:opacity-60`}>
        {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
        {busy ? labels.working : labels.submit}
      </button>
    </form>
  );
}
