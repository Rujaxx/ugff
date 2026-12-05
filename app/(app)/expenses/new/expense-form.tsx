"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AmountField } from "@/components/ui/amount-field";
import { Field, inputClass } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/state-panel";
import { parseRupees } from "@/lib/money";
import type en from "@/messages/en/expenses.json";

interface Errors {
  category?: string;
  amount?: string;
  purpose?: string;
  form?: string;
}

export function ExpenseForm({
  labels,
  categories,
}: {
  labels: (typeof en)["new"];
  categories: string[];
}) {
  const router = useRouter();
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const paise = parseRupees(amount);
    const found: Errors = {};
    if (!category) found.category = labels.errCategory;
    if (paise === null || paise <= 0) found.amount = labels.errAmount;
    if (purpose.trim() === "") found.purpose = labels.errPurpose;
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const response = await fetch("/api/expenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ category, amountPaise: paise, purpose: purpose.trim() }),
      });
      const json = (await response.json().catch(() => null)) as {
        data?: { expense: { id: string } };
        error?: { code?: string; field?: string };
      } | null;
      if (response.ok && json?.data) {
        router.push(`/expenses/${json.data.expense.id}?requested=1`);
        router.refresh();
        return;
      }
      setErrors(
        json?.error?.field === "category"
          ? { category: labels.errCategory }
          : { form: json?.error?.code === "forbidden" ? labels.errForbidden : labels.errFailed },
      );
      setBusy(false);
    } catch {
      setErrors({ form: labels.errFailed });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field id="category" label={labels.category} error={errors.category}>
        <select
          id="category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-invalid={errors.category ? true : undefined}
          className={inputClass}
        >
          <option value="">{labels.choose}</option>
          {categories.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <AmountField
        id="amount"
        label={labels.amount}
        value={amount}
        onChange={setAmount}
        error={errors.amount}
      />
      <Field id="purpose" label={labels.purpose} error={errors.purpose}>
        <textarea
          id="purpose"
          rows={3}
          maxLength={300}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          aria-invalid={errors.purpose ? true : undefined}
          className={`${inputClass} py-2`}
        />
      </Field>
      {errors.form ? (
        <p role="alert" className="text-body text-bad">
          {errors.form}
        </p>
      ) : null}
      <div className="sticky bottom-16 bg-page pt-2 md:bottom-0">
        <button
          type="submit"
          disabled={busy}
          className={`${buttonClass} w-full disabled:opacity-60`}
        >
          {busy ? <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" /> : null}
          {busy ? labels.working : labels.submit}
        </button>
      </div>
    </form>
  );
}
