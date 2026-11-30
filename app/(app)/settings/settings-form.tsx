"use client";

import { Loader2, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Field, inputClass } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { buttonClass } from "@/components/ui/state-panel";
import { parseRupees } from "@/lib/money";
import type { Settings } from "@/lib/services/settings";

interface Labels {
  groupTitle: string;
  groupName: string;
  contributionsTitle: string;
  defaultAmount: string;
  defaultAmountHint: string;
  dueDay: string;
  dueDayHint: string;
  loansTitle: string;
  maxAmount: string;
  maxInstallments: string;
  noLimitHint: string;
  oneActive: string;
  expensesTitle: string;
  categories: string;
  categoryLabelTemplate: string;
  addCategory: string;
  removeTemplate: string;
  membersCanSubmit: string;
  membersCanSubmitHint: string;
  paymentsTitle: string;
  requireConfirmation: string;
  requireConfirmationHint: string;
  on: string;
  off: string;
  save: string;
  saving: string;
  saved: string;
  nothingToSave: string;
  errors: Record<
    | "groupName"
    | "dueDay"
    | "amount"
    | "installments"
    | "categoryEmpty"
    | "categoryDuplicate"
    | "noCategories"
    | "categoryInUse"
    | "saveFailed",
    string
  >;
}

/** Paise to the text a person types: 100000 -> "1000", 150050 -> "1500.50", null -> "". */
function rupeeText(paise: number | null): string {
  if (paise === null) return "";
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}

interface Draft {
  groupName: string;
  dueDay: string;
  defaultAmount: string;
  maxAmount: string;
  maxInstallments: string;
  categories: string[];
  membersCanSubmit: boolean;
  requireConfirmation: boolean;
}

const toDraft = (s: Settings): Draft => ({
  groupName: s.groupName,
  dueDay: String(s.dueDay),
  defaultAmount: rupeeText(s.defaultContributionPaise),
  maxAmount: rupeeText(s.loanMaxAmountPaise),
  maxInstallments: s.loanMaxInstallments === null ? "" : String(s.loanMaxInstallments),
  categories: s.expenseCategories,
  membersCanSubmit: s.membersCanSubmitExpenses,
  requireConfirmation: s.requireMemberConfirmation,
});

type Errors = Partial<
  Record<
    "groupName" | "dueDay" | "defaultAmount" | "maxAmount" | "maxInstallments" | "categories",
    string
  >
>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-card border border-line p-4">
      <h2 className="font-serif text-lead">{title}</h2>
      {children}
    </section>
  );
}

export function SettingsForm({ initial, labels }: { initial: Settings; labels: Labels }) {
  const router = useRouter();
  const [saved, setSaved] = useState<Settings>(initial);
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  const [errors, setErrors] = useState<Errors>({});
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTick, setFocusTick] = useState(0);

  // After a failed check, move focus to the first field marked invalid (once it has rendered).
  useEffect(() => {
    if (focusTick > 0) document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, [focusTick]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  /** The settings that differ from what is saved, or the first problem found. */
  function build(): { patch: Record<string, unknown>; errors: Errors } {
    const found: Errors = {};
    const patch: Record<string, unknown> = {};

    const name = draft.groupName.trim();
    if (!name) found.groupName = labels.errors.groupName;
    else if (name !== saved.groupName) patch.groupName = name;

    const day = Number(draft.dueDay);
    if (!/^\d+$/.test(draft.dueDay.trim()) || day < 1 || day > 28)
      found.dueDay = labels.errors.dueDay;
    else if (day !== saved.dueDay) patch.dueDay = day;

    const money = (
      text: string,
      key: "defaultAmount" | "maxAmount",
      current: number | null,
      name: string,
    ) => {
      if (text.trim() === "") {
        if (current !== null) patch[name] = null;
        return;
      }
      const paise = parseRupees(text);
      if (paise === null || paise < 1) found[key] = labels.errors.amount;
      else if (paise !== current) patch[name] = paise;
    };
    money(
      draft.defaultAmount,
      "defaultAmount",
      saved.defaultContributionPaise,
      "defaultContributionPaise",
    );
    money(draft.maxAmount, "maxAmount", saved.loanMaxAmountPaise, "loanMaxAmountPaise");

    const inst = draft.maxInstallments.trim();
    if (inst === "") {
      if (saved.loanMaxInstallments !== null) patch.loanMaxInstallments = null;
    } else if (!/^\d+$/.test(inst) || Number(inst) < 1 || Number(inst) > 120) {
      found.maxInstallments = labels.errors.installments;
    } else if (Number(inst) !== saved.loanMaxInstallments) {
      patch.loanMaxInstallments = Number(inst);
    }

    const cats = draft.categories.map((c) => c.trim());
    if (cats.length === 0) found.categories = labels.errors.noCategories;
    else if (cats.some((c) => !c)) found.categories = labels.errors.categoryEmpty;
    else if (new Set(cats.map((c) => c.toLowerCase())).size !== cats.length) {
      found.categories = labels.errors.categoryDuplicate;
    } else if (JSON.stringify(cats) !== JSON.stringify(saved.expenseCategories)) {
      patch.expenseCategories = cats;
    }

    if (draft.membersCanSubmit !== saved.membersCanSubmitExpenses) {
      patch.membersCanSubmitExpenses = draft.membersCanSubmit;
    }
    if (draft.requireConfirmation !== saved.requireMemberConfirmation) {
      patch.requireMemberConfirmation = draft.requireConfirmation;
    }
    return { patch, errors: found };
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setMessage(null);
    const { patch, errors: found } = build();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFocusTick((tick) => tick + 1);
      return;
    }
    if (Object.keys(patch).length === 0) {
      setMessage({ text: labels.nothingToSave, bad: false });
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (response.ok) {
        const { data } = (await response.json()) as { data: { settings: Settings } };
        setSaved(data.settings);
        setDraft(toDraft(data.settings));
        setMessage({ text: labels.saved, bad: false });
        router.refresh();
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: string; field?: string };
      } | null;
      if (body?.error?.code === "wrong_state" && body.error.field === "expenseCategories") {
        setErrors({ categories: labels.errors.categoryInUse });
      } else {
        setMessage({ text: labels.errors.saveFailed, bad: true });
      }
    } catch {
      setMessage({ text: labels.errors.saveFailed, bad: true });
    } finally {
      setBusy(false);
    }
  }

  const stateText = (on: boolean) => (on ? labels.on : labels.off);

  return (
    <form onSubmit={onSubmit} noValidate className="mx-auto max-w-xl space-y-4">
      <Section title={labels.groupTitle}>
        <Field id="groupName" label={labels.groupName} error={errors.groupName}>
          <input
            id="groupName"
            value={draft.groupName}
            maxLength={80}
            aria-invalid={errors.groupName ? true : undefined}
            aria-describedby={errors.groupName ? "groupName-error" : undefined}
            onChange={(e) => set("groupName", e.target.value)}
            className={inputClass}
          />
        </Field>
      </Section>

      <Section title={labels.contributionsTitle}>
        <Field
          id="defaultAmount"
          label={labels.defaultAmount}
          hint={labels.defaultAmountHint}
          error={errors.defaultAmount}
        >
          <input
            id="defaultAmount"
            inputMode="decimal"
            value={draft.defaultAmount}
            aria-invalid={errors.defaultAmount ? true : undefined}
            aria-describedby={errors.defaultAmount ? "defaultAmount-error" : "defaultAmount-hint"}
            onChange={(e) => set("defaultAmount", e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field id="dueDay" label={labels.dueDay} hint={labels.dueDayHint} error={errors.dueDay}>
          <input
            id="dueDay"
            inputMode="numeric"
            value={draft.dueDay}
            aria-invalid={errors.dueDay ? true : undefined}
            aria-describedby={errors.dueDay ? "dueDay-error" : "dueDay-hint"}
            onChange={(e) => set("dueDay", e.target.value)}
            className={inputClass}
          />
        </Field>
      </Section>

      <Section title={labels.loansTitle}>
        <Field
          id="maxAmount"
          label={labels.maxAmount}
          hint={labels.noLimitHint}
          error={errors.maxAmount}
        >
          <input
            id="maxAmount"
            inputMode="decimal"
            value={draft.maxAmount}
            aria-invalid={errors.maxAmount ? true : undefined}
            aria-describedby={errors.maxAmount ? "maxAmount-error" : "maxAmount-hint"}
            onChange={(e) => set("maxAmount", e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field
          id="maxInstallments"
          label={labels.maxInstallments}
          hint={labels.noLimitHint}
          error={errors.maxInstallments}
        >
          <input
            id="maxInstallments"
            inputMode="numeric"
            value={draft.maxInstallments}
            aria-invalid={errors.maxInstallments ? true : undefined}
            aria-describedby={
              errors.maxInstallments ? "maxInstallments-error" : "maxInstallments-hint"
            }
            onChange={(e) => set("maxInstallments", e.target.value)}
            className={inputClass}
          />
        </Field>
        <p className="text-meta text-ink-muted">{labels.oneActive}</p>
      </Section>

      <Section title={labels.expensesTitle}>
        <fieldset className="space-y-2">
          <legend className="text-body font-medium">{labels.categories}</legend>
          {draft.categories.map((name, index) => (
            <div key={index} className="flex gap-2">
              <input
                value={name}
                maxLength={40}
                aria-label={labels.categoryLabelTemplate.replace("{number}", String(index + 1))}
                aria-invalid={errors.categories ? true : undefined}
                onChange={(e) =>
                  set(
                    "categories",
                    draft.categories.map((c, i) => (i === index ? e.target.value : c)),
                  )
                }
                className={inputClass}
              />
              <button
                type="button"
                aria-label={labels.removeTemplate.replace("{name}", name || String(index + 1))}
                onClick={() =>
                  set(
                    "categories",
                    draft.categories.filter((_, i) => i !== index),
                  )
                }
                className="flex size-12 shrink-0 items-center justify-center rounded-card border border-line"
              >
                <X size={20} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          ))}
          {errors.categories ? (
            <p role="alert" className="text-meta text-bad">
              {errors.categories}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => set("categories", [...draft.categories, ""])}
            className="inline-flex min-h-12 items-center gap-2 rounded-card border border-line px-4 text-body"
          >
            <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
            {labels.addCategory}
          </button>
        </fieldset>
        <Switch
          id="membersCanSubmit"
          label={labels.membersCanSubmit}
          hint={labels.membersCanSubmitHint}
          checked={draft.membersCanSubmit}
          stateText={stateText(draft.membersCanSubmit)}
          onChange={(next) => set("membersCanSubmit", next)}
        />
      </Section>

      <Section title={labels.paymentsTitle}>
        <Switch
          id="requireConfirmation"
          label={labels.requireConfirmation}
          hint={labels.requireConfirmationHint}
          checked={draft.requireConfirmation}
          stateText={stateText(draft.requireConfirmation)}
          onChange={(next) => set("requireConfirmation", next)}
        />
      </Section>

      <div aria-live="polite" className="min-h-6">
        {message ? (
          <p
            role={message.bad ? "alert" : "status"}
            className={`text-body ${message.bad ? "text-bad" : "text-ok"}`}
          >
            {message.text}
          </p>
        ) : null}
      </div>
      <button type="submit" disabled={busy} className={`${buttonClass} w-full disabled:opacity-60`}>
        {busy ? (
          <>
            <Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />
            {labels.saving}
          </>
        ) : (
          labels.save
        )}
      </button>
    </form>
  );
}
